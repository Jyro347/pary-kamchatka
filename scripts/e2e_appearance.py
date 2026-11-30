import json
import os
import sqlite3
from datetime import datetime
from pathlib import Path

from playwright.sync_api import expect, sync_playwright

import e2e_realtime as fixture


VIEWPORTS = [(320, 800), (390, 844), (430, 932), (768, 1024), (1024, 768),
             (1280, 800), (1440, 900), (1920, 1080)]
DESIGNS = {"classic": "Обычный", "glass": "Зеркальный"}
MODES = {"light": "Светлая", "dark": "Тёмная"}

SURFACE = r"""(element, textSelector) => {
  const toColor = (s) => s.match(/[\d.]+/g).map(Number);
  const blend = (front, behind) => behind.map((v, i) => v*(1-(front[3] ?? 1))+front[i]*(front[3] ?? 1));
  const luminance = (rgb) => rgb.reduce((sum,v,i) => {
    const channel = v/255;
    return sum + [0.2126,0.7152,0.0722][i]*(channel <= 0.04045 ? channel/12.92 : ((channel+0.055)/1.055)**2.4);
  },0);
  const text = element.querySelector(textSelector) || element;
  const chain = [];
  for (let n = text; n; n = n.parentElement) chain.unshift(getComputedStyle(n));
  let samples = [[255,255,255]];
  for (const style of chain) {
    if (style.backgroundColor.startsWith('rgb')) samples = samples.map(bg => blend(toColor(style.backgroundColor), bg));
    const stops = Array.from(style.backgroundImage.matchAll(/rgba?\([\d., ]+\)/g), x=>toColor(x[0]));
    if (stops.length) {
      samples = stops.flatMap(stop => samples.map(bg=>blend(stop,bg)));
      samples.sort((a,b)=>luminance(a)-luminance(b));
      samples = [samples[0], samples.at(-1)];
    }
  }
  const ink = toColor(getComputedStyle(text).color);
  const contrast = samples.map(bg=>{
    const a=luminance(blend(ink,bg)), b=luminance(bg);
    return (Math.max(a,b)+0.05)/(Math.min(a,b)+0.05);
  });
  return {low:Math.min(...samples.map(luminance)), high:Math.max(...samples.map(luminance)),
    contrast:Math.min(...contrast), color:getComputedStyle(text).color};
}"""


def navigate(page, label: str, width: int) -> None:
    nav = page.locator(".dc-nav" if width >= 1024 else ".bottom-nav")
    button = nav.get_by_role("button", name=label, exact=True)
    expect(button).to_be_visible()
    button.click()


def capture(page, directory, name):
    page.evaluate("scrollTo(0,0)")
    page.screenshot(path=directory / f"{name}.png", animations="disabled")


def appearance(page, design, mode):
    settings = page.locator(".appearance-settings")
    settings.get_by_role("button", name=DESIGNS[design], exact=True).click()
    settings.get_by_role("button", name=MODES[mode], exact=True).click()
    expect(page.locator("html")).to_have_attribute("data-color-mode", mode)
    expect(page.locator("html")).to_have_attribute("data-visual-style", design)


def box(page, selector, text, mode, *, audit_only=False):
    target = page.locator(selector).first
    expect(target).to_be_visible()
    stat = target.evaluate(SURFACE, text)
    if not audit_only:
        matched_palette = stat["low"] >= 0.55 if mode == "light" else stat["high"] < 0.23
        assert matched_palette, (selector, mode, stat)
        if mode == "light":
            assert stat["contrast"] >= 4.5, (selector, text, stat)
    return stat


def profile_layout(page):
    areas = page.locator(".profile-card, .profile-column > .profile-section")
    rectangles = areas.evaluate_all("""items => items.map(element=>{
      const r=element.getBoundingClientRect();
      return {name:element.className, x:r.x, y:r.y, right:r.right, bottom:r.bottom};
    })""")
    assert len(rectangles) >= 6, rectangles
    for i, first in enumerate(rectangles):
        for second in rectangles[i+1:]:
            overlap = (min(first["right"], second["right"])-max(first["x"], second["x"]) > 1 and
                       min(first["bottom"], second["bottom"])-max(first["y"], second["y"]) > 1)
            assert not overlap, (first, second)


def no_page_overflow(page, name):
    viewport = page.evaluate("""() => {
      const {scrollWidth} = document.documentElement;
      const outside = [...document.querySelectorAll('body *')].filter(el => {
        const r = el.getBoundingClientRect();
        for (let p=el.parentElement;p&&p!==document.body;p=p.parentElement) {
          if (/hidden|clip|auto|scroll/.test(getComputedStyle(p).overflowX) &&
              p.getBoundingClientRect().right <= innerWidth+4) return false;
        }
        return r.width > 0 && r.right > innerWidth+4;
      }).sort((a,b)=>b.getBoundingClientRect().right-a.getBoundingClientRect().right);
      return {width:innerWidth, scrollWidth, outside:outside.slice(0,8).map(el=>[
        el.tagName, typeof el.className==='string'?el.className:'', Math.round(el.getBoundingClientRect().right)
      ])};
    }""")
    assert viewport["scrollWidth"] <= viewport["width"] + 1, (name, viewport)


def synthetic_marks(user_id):
    with sqlite3.connect(str(fixture.DB_PATH)) as db:
        rows = db.execute("SELECT id, starts_at, week_start FROM lessons WHERE group_id = ? AND status = 'scheduled' ORDER BY starts_at DESC", ("g26-d",)).fetchall()
        weeks = [row[2] for row in rows]
        week = "2026-11-23" if "2026-11-23" in weeks else weeks[0]
        lessons = [row for row in rows if row[2] == week][:2]
        db.execute("UPDATE users SET login = ? WHERE id = ?", ("VISUAL_TEST_" + user_id[-8:] + "_LONG_LOGIN_" * 4, user_id))
        db.executemany("INSERT INTO attendance (user_id,lesson_id,value,updated_at) VALUES (?,?,?,?)",
                       [(user_id, row[0], ("present", "absent")[i], row[1]) for i, row in enumerate(lessons)])
        return week


def main():
    audit_only = os.environ.get("PARY_VISUAL_BASELINE") == "1"
    viewports = [(390, 844), (1440, 900)] if audit_only else VIEWPORTS
    directory = Path(os.environ.get("PARY_VISUAL_OUTPUT", fixture.SCREENSHOTS_DIR / "matrix"))
    directory.mkdir(parents=True, exist_ok=True)
    credentials = fixture._create_e2e_users()
    uid = credentials["admin_id"]
    try:
        week = synthetic_marks(uid)
        with sync_playwright() as playwright:
            browser = playwright.chromium.launch(executable_path=os.environ.get("PARY_E2E_CHROMIUM"))
            context = browser.new_context(viewport={"width":390,"height":844},color_scheme="dark",reduced_motion="reduce")
            context.add_cookies([{"name":"pary_session","value":credentials["admin_token"],
                                  "url":fixture.BASE_WEB,"httpOnly":True,"sameSite":"Lax"}])
            context.add_init_script(f"""localStorage.setItem('pary:update:cat-and-design:v1:{uid}', 'seen');
                localStorage.setItem('pary:pwa-install-reminder:v1:{uid}', '{{"disabled":true,"lastShownAt":0}}');""")
            page = context.new_page()
            page.clock.set_fixed_time(datetime.fromisoformat(week + "T01:00:00+00:00"))
            errors = []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
            samples = {}
            page.goto(f"{fixture.BASE_WEB}/?date={week}")
            expect(page.locator(".bottom-nav")).to_be_visible()
            for design in DESIGNS:
                for mode in MODES:
                    if audit_only and mode != "light":
                        continue
                    for width, height in viewports:
                        size = {"width":width,"height":height}
                        page.set_viewport_size(size)
                        tag = f"{design}-{mode}-{width}x{height}"
                        print(tag, flush=True)
                        navigate(page,"Профиль",width)
                        appearance(page,design,mode)
                        capture(page,directory,tag+"-profile")
                        page.locator(".appearance-settings").screenshot(path=directory/(tag+"-settings.png"))
                        if not audit_only:
                            profile_layout(page)
                            if width in (390, 1440):
                                toggle = page.get_by_role("switch",name="Показывать кота")
                                toggle.click()
                                profile_layout(page)
                                toggle.click()
                                change = page.get_by_role("button",name="Сменить пароль",exact=False)
                                change.click()
                                expect(page.locator('.account-setting[data-open="true"] input[name="new-password"]')).to_be_visible()
                                profile_layout(page)
                                change.click()
                                profile_layout(page)
                        samples[tag+"-profile"] = box(page,".profile-card","h2",mode,audit_only=audit_only)
                        if not audit_only:
                            box(page,".account-settings-list",".account-setting-heading strong",mode)
                            box(page,".profile-cat",".section-caption h2",mode)
                        no_page_overflow(page,(tag,"profile"))

                        navigate(page,"Расписание",width)
                        toolbar = ".dc-toolbar" if width >= 1024 else ".week-toolbar"
                        expect(page.locator(toolbar).locator("button").first).to_be_visible()
                        lesson = ".dc-lesson:visible" if width >= 1024 else ".lesson-card:visible"
                        expect(page.locator(lesson).first).to_be_visible()
                        capture(page,directory,tag+"-schedule")
                        rail = ".dc-rail" if width >= 1024 else ".bottom-nav"
                        samples[tag+"-rail"] = box(page,rail,".dc-brand strong" if width >= 1024 else "button:not(.nav-active)",mode,audit_only=audit_only)
                        if not audit_only:
                            assert page.locator(toolbar).evaluate("""el=>{const s=getComputedStyle(el);
                                return s.backgroundColor==='rgba(0, 0, 0, 0)' && s.backgroundImage==='none' && s.boxShadow==='none';}""")
                            box(page,lesson,"h3",mode)
                            no_page_overflow(page,(tag,"schedule"))
                        if not audit_only and width >= 1024:
                            box(page,".dc-insights > article","h3",mode)
                            if mode == "light":
                                box(page,".dc-tools .group-picker-trigger","strong",mode)
                                box(page,".dc-view-switch","button:not(.is-active)",mode)
                            page.locator(".dc-view-switch").get_by_role("button",name="Неделя",exact=True).click()
                            expect(page.locator(".dc-week-card").first).to_be_visible()
                            if width == 1440:
                                capture(page,directory,tag+"-week")
                            page.locator(".dc-view-switch").get_by_role("button",name="День",exact=True).click()

                        navigate(page,"Посещаемость",width)
                        expect(page.locator(".attendance-overview")).to_be_visible()
                        capture(page,directory,tag+"-attendance")
                        samples[tag+"-attendance"] = box(page,".attendance-overview",".attendance-ring strong",mode,audit_only=audit_only)
                        if not audit_only:
                            box(page,".attendance-numbers > div","small",mode)
                            box(page,".marked-list article","h3",mode)
                            no_page_overflow(page,(tag,"attendance"))

                        page.goto(f"{fixture.BASE_WEB}/admin")
                        expect(page.locator("html")).to_have_attribute("data-color-mode", mode)
                        expect(page.locator(".admin-groups article").first).to_be_visible()
                        capture(page,directory,tag+"-admin")
                        if not audit_only:
                            box(page,".admin-groups article","h3",mode)
                            no_page_overflow(page,(tag,"admin"))
                        page.goto(f"{fixture.BASE_WEB}/?date={week}")

            if not audit_only:
                page.reload()
                expect(page.locator("html")).to_have_attribute("data-color-mode", "dark")
                expect(page.locator("html")).to_have_attribute("data-visual-style", "glass")
                navigate(page,"Профиль",viewports[-1][0])
                page.locator(".appearance-settings").get_by_role("button",name="Системная").click()
                page.emulate_media(color_scheme="light")
                expect(page.locator("html")).to_have_attribute("data-color-mode", "light")
                offline = context.new_page()
                offline.emulate_media(color_scheme="light")
                offline.goto(f"{fixture.BASE_WEB}/offline.html")
                expect(offline.locator("html")).to_have_attribute("data-color-mode", "light")
                assert not errors, errors
            (directory / "computed-styles.json").write_text(json.dumps(samples,indent=2), encoding="utf-8")
            browser.close()
    finally:
        with sqlite3.connect(str(fixture.DB_PATH)) as db:
            db.execute("DELETE FROM attendance WHERE user_id = ?", (uid,))
        fixture._cleanup_e2e_users(credentials)
    print(f"Visual E2E passed: {len(viewports)} viewports and {len(samples)} computed samples.")


if __name__ == "__main__":
    main()
