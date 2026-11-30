import { getDocumentProxy, getResolvedPDFJS } from 'unpdf';
import type { Group, PdfSourceCell } from '@/domain/types';
import { MAX_PDF_BYTES } from '@/domain/college-schedule';

export type ParsedPdfLesson = {
  groupId: string;
  dayIndex: number;
  slot: number;
  weekType: 'both' | 'upper' | 'lower';
  subject: string;
  teacher: string;
  room: string | null;
  lessonType: null;
  status: 'scheduled' | 'cancelled';
  deliveryMode: 'onsite' | 'remote';
  reviewReason?: string;
  startsOn?: string;
  endsOn?: string;
  onlyOn?: string;
  onsiteDates?: string[];
  onsiteMove?: { date: string; firstSlot: number; lastSlot: number };
};

export type ParsedPdfSchedule = {
  groups: Group[];
  lessons: ParsedPdfLesson[];
  effectiveFrom: string | null;
  pages: number;
  warnings: string[];
  groupEndsOn?: Record<string, string>;
};

type Text = { value: string; x: number; y: number; width: number; height: number };
type Rect = PdfSourceCell['bounds'];
export type ParsedPdfCell = PdfSourceCell & { groupId: string };
type Matrix = [number, number, number, number, number, number];
type Row = { slot: number; day: number; y0: number; y1: number };
const WEEKDAYS = ['ПОНЕДЕЛЬНИК', 'ВТОРНИК', 'СРЕДА', 'ЧЕТВЕРГ', 'ПЯТНИЦА', 'СУББОТА'];
const MAX_PAGES = 8;
const DEADLINE_MS = 12_000;

function fail(message: string): never { throw new Error(`Не удалось разобрать PDF: ${message}`); }
function normalized(value: string): string { return value.replace(/\s+/g, '').toLocaleUpperCase('ru'); }
function clean(value: string): string { return value.replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim(); }
function multiply(a: Matrix, b: Matrix): Matrix {
  return [a[0]*b[0]+a[2]*b[1], a[1]*b[0]+a[3]*b[1], a[0]*b[2]+a[2]*b[3], a[1]*b[2]+a[3]*b[3], a[0]*b[4]+a[2]*b[5]+a[4], a[1]*b[4]+a[3]*b[5]+a[5]];
}
function point(matrix: Matrix, x: number, y: number): [number, number] {
  return [matrix[0]*x+matrix[2]*y+matrix[4], matrix[1]*x+matrix[3]*y+matrix[5]];
}
function cluster(values: number[], tolerance: number): number[] {
  const groups: number[][] = [];
  for (const value of [...values].sort((a,b) => a-b)) {
    const last = groups.at(-1);
    if (last && value - last[0] <= tolerance) last.push(value);
    else groups.push([value]);
  }
  return groups.map(group => group.reduce((sum,v) => sum+v,0)/group.length);
}
function coverage(spans: [number, number][], start: number, end: number): number {
  let covered = 0, cursor = start;
  for (const [left,right] of spans.sort((a,b) => a[0]-b[0])) {
    const from = Math.max(start,left,cursor), to = Math.min(end,right);
    if (to > from) { covered += to-from; cursor = to; }
  }
  return covered / (end-start);
}
function lines(texts: Text[], tolerance: number): string[] {
  const ys = cluster(texts.map(text => text.y), tolerance);
  return ys.map(y => texts.filter(text => Math.abs(text.y-y) <= tolerance).sort((a,b) => a.x-b.x).map(text => text.value).join(' ')).map(clean).filter(Boolean);
}

function shortDate(value: string, effectiveFrom: string | null): string | undefined {
  const [day, month] = value.match(/\d+/g)?.map(Number) ?? [];
  if (!effectiveFrom || !day || !month) return undefined;
  const [sourceYear, sourceMonth] = effectiveFrom.split('-').map(Number);
  const year = sourceYear + (sourceMonth - month > 6 ? 1 : 0);
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return undefined;
  return date.toISOString().slice(0, 10);
}

function parseEntry(sourceLines: string[], weekType: ParsedPdfLesson['weekType'], day: number, slot: number, effectiveFrom: string | null): Omit<ParsedPdfLesson, 'groupId'> | null {
  if (!sourceLines.length) return null;
  const rules: Pick<ParsedPdfLesson, 'startsOn' | 'endsOn' | 'onlyOn' | 'onsiteDates' | 'onsiteMove'> = {};
  const entryLines: string[] = [];
  let remote = false;
  let movedOnsite = false;
  for (const line of sourceLines) {
    const qualifier = line.match(/(?:^|\()(С|ДО)\s+(\d{1,2}\.\d{2})\)?$/iu);
    const singleDate = line.match(/^(\d{1,2}\.\d{2})$/u);
    const limit = shortDate(qualifier?.[2] ?? singleDate?.[1] ?? '', effectiveFrom);
    if (limit) {
      if (qualifier) rules[qualifier[1].toUpperCase() === 'С' ? 'startsOn' : 'endsOn'] = limit;
      else rules.onlyOn = limit;
      const remainder = qualifier ? line.slice(0, qualifier.index).trim() : '';
      if (remainder) entryLines.push(remainder);
      continue;
    }
    const delivery = line.match(/(?:^|\s)ДИСТАНТ(?=\s*(?:$|\(ОЧНО\s|\d{2,4}[А-Яа-яA-Za-z]?$))/iu);
    if (delivery) {
      remote = true;
      const start = delivery.index ?? 0;
      const remainder = line.slice(0, start).trim();
      const tail = line.slice(start + delivery[0].length).trim();
      if (remainder) entryLines.push(remainder);
      if (/^\d{2,4}[А-Яа-яA-Za-z]?$/u.test(tail)) entryLines.push(tail);
      else if (/^\(ОЧНО\s+\d{1,2}\.\d{2}(?:\s*,\s*\d{1,2}\.\d{2})*\)$/iu.test(tail)) {
        rules.onsiteDates = (tail.match(/\d{1,2}\.\d{2}/g) ?? [])
          .map(value => shortDate(value, effectiveFrom)).filter((date): date is string => Boolean(date));
      } else if (tail) {
        const move = tail.match(/^\(ОЧНО\s+(\d{1,2}\.\d{2})\s+\(?([1-7])\s*[-–—]\s*([1-7])\s+ПАРЫ(?:\s*[-–—]\s*([А-ЯЁ]+))?\)\)?$/iu);
        const date = shortDate(move?.[1] ?? '', effectiveFrom);
        const firstSlot = Number(move?.[2]), lastSlot = Number(move?.[3]);
        const dayName = date ? WEEKDAYS[(new Date(date).getUTCDay() + 6) % 7] : undefined;
        if (date && dayName && firstSlot <= lastSlot && (!move?.[4] || move[4].toUpperCase() === dayName)) {
          rules.onsiteMove = { date, firstSlot, lastSlot };
        } else movedOnsite = true;
      }
      continue;
    }
    entryLines.push(line);
  }
  if (!entryLines.length) return null;
  const roomMatch = entryLines.at(-1)?.match(/(?:^|\s)(\d{2,4}[А-Яа-яA-Za-z]?)$/u);
  let room: string | null = null;
  if (roomMatch) {
    room = roomMatch[1];
    const tail = entryLines.pop()!.slice(0, roomMatch.index).trim();
    if (tail) entryLines.push(tail);
  }
  let teacher = '';
  const candidate = entryLines.at(-1) ?? '';
  // The source sometimes prints only a surname. Do not invent initials.
  const teacherMatch = candidate.match(/(?:^|\s)([А-ЯЁ][А-ЯЁа-яё-]+\s+[А-ЯЁ]\.(?:[А-ЯЁ][.,])?[,]?)$/u);
  if (teacherMatch) {
    teacher = teacherMatch[1];
    const remainder = entryLines.pop()!.slice(0,teacherMatch.index).trim();
    if (remainder) entryLines.push(remainder);
  } else if (entryLines.length >= 2 && /^[А-ЯЁ-]{3,}$/u.test(candidate)) {
    teacher = entryLines.pop()!;
  }
  const subject = clean(entryLines.join(' '));
  if (!subject || subject.length > 300 || teacher.length > 150) fail(`нечитаемая ячейка: ${WEEKDAYS[day]}, пара ${slot}.`);
  const reasons = [!teacher ? 'Не удалось определить преподавателя' : !teacher.includes('.') ? 'В PDF преподаватель указан без инициалов' : '', !remote && !room ? 'В PDF не указан кабинет' : '', movedOnsite ? 'В PDF есть отдельный перенос очной пары на другой слот' : ''].filter(Boolean);
  return { dayIndex: day, slot, weekType, subject, teacher, room, lessonType: null, status: 'scheduled', deliveryMode: remote ? 'remote' : 'onsite', ...rules, ...(reasons.length ? {reviewReason: reasons.join('. ')} : {}) };
}

function parseTable(texts: Text[], rects: Rect[], knownGroups: Group[], page: number, effectiveFrom: string | null): { groups: Group[]; lessons: ParsedPdfLesson[]; cells: ParsedPdfCell[]; groupEndsOn: Record<string, string> } {
  const groupTexts = texts.filter(text => /^\d{2}(?:\.\d{2})?\s*[А-ЯЁа-яё]{1,4}$/u.test(text.value));
  const headerYs = cluster(groupTexts.map(text => text.y), 2);
  const headerY = headerYs.find(y => groupTexts.filter(text => Math.abs(text.y-y)<2).length >= 2);
  if (headerY === undefined) fail('не найдена строка групп. Нужен текстовый PDF с таблицей расписания колледжа.');
  const headers = groupTexts.filter(text => Math.abs(text.y-headerY)<2).sort((a,b) => a.x-b.x);
  if (headers.length > 32 || new Set(headers.map(text => normalized(text.value))).size !== headers.length) fail('некорректная строка групп.');
  const groupMap = new Map(knownGroups.map(group => [normalized(group.name),group]));
  const groups = headers.map(header => {
    const group = groupMap.get(normalized(header.value));
    if (!group) fail(`группа «${header.value}» отсутствует в приложении. Сначала добавьте её.`);
    return group;
  });
  const scale = Math.max(...headers.map(text => text.height)) / 18;
  const tolerance = Math.max(0.8, 1.5*scale);
  // Excel can draw one column border as short segments. Use their combined coverage.
  const belowHeader = rects.filter(rect => rect.y0 > headerY && rect.y1-rect.y0 > 3*scale && rect.x1-rect.x0 < 3*scale);
  const dataBottom = Math.max(...belowHeader.map(rect => rect.y1));
  if (!Number.isFinite(dataBottom)) fail('не найдены границы таблицы.');
  const verticalXs = cluster(belowHeader.map(rect => (rect.x0+rect.x1)/2), tolerance).filter(x => {
    const spans = belowHeader.filter(rect => Math.abs((rect.x0+rect.x1)/2-x) <= tolerance).map(rect => [rect.y0,rect.y1] as [number,number]);
    return coverage(spans, headerY + 2*scale, dataBottom) > 0.7;
  });
  const firstCenter = headers[0].x+headers[0].width/2, lastCenter = headers.at(-1)!.x+headers.at(-1)!.width/2;
  const left = verticalXs.filter(x => x<firstCenter).at(-1), right = verticalXs.find(x => x>lastCenter);
  if (left === undefined || right === undefined) fail('не найдены внешние границы колонок.');
  const edges = verticalXs.filter(x => x>=left && x<=right);
  if (edges.length < 3 || edges.length > headers.length+1) fail('не распознаны колонки групп.');
  const columns = edges.slice(0,-1).map((x0,index) => ({x0,x1:edges[index+1],groups: groups.filter((_,i) => headers[i].x+headers[i].width/2>x0 && headers[i].x+headers[i].width/2<edges[index+1])}));
  if (columns.some(column => !column.groups.length) || columns.reduce((sum,column) => sum+column.groups.length,0) !== groups.length) fail('неоднозначные объединённые колонки групп.');
  const groupEndsOn: Record<string, string> = {};
  for (const column of columns) {
    const period = texts.find(text => text.y > headerY && text.y < headerY + 45*scale &&
      text.x + text.width/2 > column.x0 && text.x + text.width/2 < column.x1 &&
      /^\d{2}\.\d{2}\.\d{4}\s*[-–—]\s*\d{2}\.\d{2}\.\d{4}$/.test(text.value));
    if (!period) continue;
    const [day, month, year] = period.value.match(/\d+/g)!.slice(-3);
    for (const group of column.groups) groupEndsOn[group.id] = `${year}-${month}-${day}`;
  }
  const numbers = texts.filter(text => text.x+text.width < left+tolerance && text.y>headerY && text.y<dataBottom && /^\d{1,2}$/.test(text.value)).sort((a,b) => a.y-b.y);
  if (!numbers.length || numbers.length>42) fail('не найдены номера пар.');
  const numberXs = cluster(numbers.map(text=>text.x),tolerance);
  const numberX = numberXs.sort((a,b)=>numbers.filter(text=>Math.abs(text.x-b)<tolerance).length-numbers.filter(text=>Math.abs(text.x-a)<tolerance).length)[0];
  const rowLabels = numbers.filter(text=>Math.abs(text.x-numberX)<tolerance);
  const horizontals = rects.filter(rect => rect.y1-rect.y0 < 3*scale && rect.x1-rect.x0 > 10*scale && rect.y0>headerY);
  const fullYs = cluster(horizontals.map(rect => (rect.y0+rect.y1)/2), tolerance).filter(y => coverage(horizontals.filter(rect => Math.abs((rect.y0+rect.y1)/2-y)<tolerance).map(rect=>[rect.x0,rect.x1]),left,right)>0.97);
  let day = -1, previousSlot = 0;
  const rows: Row[] = rowLabels.map(label => {
    const slot = Number(label.value);
    if(slot<1||slot>7)fail(`неподдерживаемый номер пары ${slot}.`);
    if (slot === 1) { day++; previousSlot=0; }
    if (day < 0 || day>5 || slot!==previousSlot+1) fail('нарушена последовательность дней или номеров пар.');
    previousSlot=slot;
    const center = label.y-label.height*0.35;
    const y0=fullYs.filter(y=>y<center).at(-1),y1=fullYs.find(y=>y>center);
    if (y0===undefined || y1===undefined || y1-y0<label.height*2) fail(`не найдены границы пары ${slot}.`);
    return {slot,day,y0,y1};
  });
  if (day !== 5 || new Set(rows.filter(row=>row.day===0).map(row=>row.slot)).size<4 || rows.some((row,index)=>index>0&&row.y0<rows[index-1].y1-tolerance)) fail('ожидалась таблица с понедельника по субботу.');
  for (let dayIndex=0;dayIndex<6;dayIndex++) {
    const dayRows=rows.filter(row=>row.day===dayIndex);
    const dayName=texts.filter(text=>text.x+text.width<numberX-tolerance&&text.y>dayRows[0].y0&&text.y<dayRows.at(-1)!.y1).sort((a,b)=>a.y-b.y).map(text=>text.value).join('').replace(/\s/g,'');
    if (dayName !== WEEKDAYS[dayIndex]) fail(`не распознан день «${dayName}».`);
  }
  const body = texts.filter(text=>text.x+text.width/2>=left-tolerance&&text.x+text.width/2<=right+tolerance&&text.y-text.height*0.35>rows[0].y0&&text.y-text.height*0.35<dataBottom);
  const assigned = new Set<Text>();
  const lessons: ParsedPdfLesson[]=[];
  const cells: ParsedPdfCell[] = [];
  for(const row of rows) for(const column of columns) {
    const cell = body.filter(text=>text.x+text.width/2>=column.x0&&text.x+text.width/2<column.x1&&text.y-text.height*0.35>row.y0&&text.y-text.height*0.35<row.y1);
    cell.forEach(text=>assigned.add(text));
    const splitYs=cluster(horizontals.filter(rect=>rect.y0>row.y0+(row.y1-row.y0)*0.2&&rect.y1<row.y1-(row.y1-row.y0)*0.2&&coverage([[rect.x0,rect.x1]],column.x0,column.x1)>0.95).map(rect=>(rect.y0+rect.y1)/2),tolerance);
    if(splitYs.length>1) fail(`несколько разделителей в ячейке: ${WEEKDAYS[row.day]}, пара ${row.slot}.`);
    const split = splitYs[0];
    const parts = split === undefined
      ? [{ weekType: 'both' as const, y0: row.y0, y1: row.y1, texts: cell }]
      : [
        { weekType: 'upper' as const, y0: row.y0, y1: split, texts: cell.filter(text => text.y - text.height * 0.35 < split) },
        { weekType: 'lower' as const, y0: split, y1: row.y1, texts: cell.filter(text => text.y - text.height * 0.35 >= split) },
      ];
    for (const part of parts) {
      const sourceLines = lines(part.texts, Math.max(0.7, Math.min(...part.texts.map(text => text.height)) * 0.15));
      const entry = parseEntry(sourceLines, part.weekType, row.day, row.slot, effectiveFrom);
      for (const group of column.groups) {
        cells.push({ groupId: group.id, page, dayIndex: row.day, slot: row.slot, weekType: part.weekType,
          bounds: { x0: column.x0, x1: column.x1, y0: part.y0, y1: part.y1 }, lines: sourceLines });
        if (entry) lessons.push({ groupId: group.id, ...entry });
      }
    }
  }
  if (assigned.size !== body.length) fail('часть текста таблицы не попала в ячейки. Импорт остановлен, чтобы не потерять занятия.');
  if (!lessons.length) fail('в таблице нет занятий.');
  return {groups,lessons,cells,groupEndsOn};
}

/** Parses the college's text PDF table; bell times and week parity are supplied separately. */
export async function parseSchedulePdf(bytes: Uint8Array, knownGroups: Group[]): Promise<ParsedPdfSchedule & { cells: ParsedPdfCell[] }> {
  if (!bytes.length || bytes.length>MAX_PDF_BYTES) fail('файл должен быть непустым и не больше 4 МБ.');
  if (new TextDecoder().decode(bytes.subarray(0,5))!=='%PDF-') fail('файл не является PDF.');
  const started=Date.now();
  const checkDeadline=()=>{if(Date.now()-started>DEADLINE_MS) fail('разбор занял слишком много времени. Загрузите более простой PDF.');};
  const opening=getDocumentProxy(bytes.slice(),{stopAtErrors:true,maxImageSize:5_000_000,verbosity:0});
  let timer: ReturnType<typeof setTimeout> | undefined;
  let document: Awaited<typeof opening> | undefined;
  try {
    document=await Promise.race([opening,new Promise<never>((_,reject)=>{timer=setTimeout(()=>reject(new Error('Не удалось разобрать PDF: превышено время обработки.')),DEADLINE_MS);})]);
    clearTimeout(timer);
    if(document.numPages>MAX_PAGES) fail(`максимум ${MAX_PAGES} страниц; страницы не будут пропущены.`);
    const {OPS}=await getResolvedPDFJS();
    const lessons: ParsedPdfLesson[]=[], groupMap=new Map<string,Group>();
    const cells: ParsedPdfCell[] = [];
    const groupEndsOn: Record<string, string> = {};
    let effectiveFrom:string|null=null;
    for(let pageIndex=1;pageIndex<=document.numPages;pageIndex++) {
      checkDeadline();
      const page=await document.getPage(pageIndex);
      if(page.rotate!==0) fail(`страница ${pageIndex} повёрнута. Экспортируйте таблицу в PDF без поворота.`);
      const content=await page.getTextContent();
      if(content.items.length>50_000) fail(`слишком много текста на странице ${pageIndex}.`);
      const viewport=page.getViewport({scale:1});
      const texts:Text[]=content.items.filter(item=>'str' in item&&item.str.trim()).map(item=>{
        if(!('str' in item)) fail('неизвестный текстовый элемент.');
        const [x,y]=point(viewport.transform as Matrix,item.transform[4],item.transform[5]);
        return {value:clean(item.str),x,y,width:item.width,height:item.height};
      });
      const operators=await page.getOperatorList();
      if(operators.fnArray.length>100_000) fail(`слишком сложная страница ${pageIndex}.`);
      const images=operators.fnArray.some(fn=>[OPS.paintImageXObject,OPS.paintInlineImageXObject,OPS.paintImageMaskXObject].includes(fn));
      if(!texts.length) { if(images) fail(`страница ${pageIndex} является сканом. Нужен PDF с выделяемым текстом.`); page.cleanup(); continue; }
      const dateText=texts.map(text=>text.value).join(' ').match(/(?:^|\s)С\s+(\d{2})\.(\d{2})\.(\d{4})(?:\s|$)/iu);
      if(dateText) {
        const date=`${dateText[3]}-${dateText[2]}-${dateText[1]}`;
        const parsed=new Date(`${date}T00:00:00Z`);
        if(Number.isNaN(parsed.valueOf())||parsed.toISOString().slice(0,10)!==date) fail('неверная дата начала расписания.');
        if(effectiveFrom&&effectiveFrom!==date) fail('на страницах указаны разные даты начала расписания.');
        effectiveFrom=date;
      }
      const rects:Rect[]=[];
      let matrix:Matrix=[1,0,0,1,0,0];
      const stack:Matrix[]=[];
      for(let index=0;index<operators.fnArray.length;index++) {
        const fn=operators.fnArray[index], args=operators.argsArray[index] as unknown[];
        if(fn===OPS.save) stack.push([...matrix]);
        else if(fn===OPS.restore) matrix=stack.pop()??[1,0,0,1,0,0];
        else if(fn===OPS.transform) matrix=multiply(matrix,args as Matrix);
        else if(fn===OPS.constructPath&&[OPS.fill,OPS.eoFill,OPS.stroke,OPS.fillStroke,OPS.eoFillStroke].includes(args[0] as number)) {
          const bounds=args[2] as ArrayLike<number>|null;
          if(!bounds||bounds.length!==4) continue;
          const transform=multiply(viewport.transform as Matrix,matrix);
          const corners=[point(transform,bounds[0],bounds[1]),point(transform,bounds[2],bounds[1]),point(transform,bounds[0],bounds[3]),point(transform,bounds[2],bounds[3])];
          const xs=corners.map(corner=>corner[0]),ys=corners.map(corner=>corner[1]);
          rects.push({x0:Math.min(...xs),x1:Math.max(...xs),y0:Math.min(...ys),y1:Math.max(...ys)});
        }
      }
      checkDeadline();
      const table=parseTable(texts,rects,knownGroups,pageIndex,effectiveFrom);
      table.groups.forEach(group=>groupMap.set(group.id,group));
      Object.assign(groupEndsOn, table.groupEndsOn);
      lessons.push(...table.lessons);
      cells.push(...table.cells);
      page.cleanup();
    }
    if(!lessons.length) fail('файл пуст или не содержит таблицы расписания.');
    // A both-weeks entry overlaps either variant just as two upper entries do.
    const keys=lessons.flatMap(lesson=>(lesson.weekType==='both'?['upper','lower']:[lesson.weekType]).map(type=>`${lesson.groupId}:${lesson.dayIndex}:${lesson.slot}:${type}`));
    if(new Set(keys).size!==keys.length) fail('на страницах есть повторяющиеся занятия для одной группы и пары.');
    checkDeadline();
    return {groups:[...groupMap.values()],lessons,cells,effectiveFrom,groupEndsOn,pages:document.numPages,warnings:effectiveFrom?[]:['В PDF не найдена дата начала действия расписания.']};
  } catch(error) {
    if(error instanceof Error && error.message.startsWith('Не удалось разобрать PDF:')) throw error;
    return fail('файл повреждён, защищён паролем или имеет неподдерживаемый формат.');
  } finally {
    clearTimeout(timer);
    if(document) await document.loadingTask.destroy();
    else void opening.then(pdf=>pdf.loadingTask.destroy(),()=>undefined);
  }
}
