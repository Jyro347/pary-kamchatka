import { describe, expect, it } from 'vitest';
import { parseAppearance } from '../appearance';

describe('appearance preferences', () => {
  it('retains the old classic dark style and corner setting', () => {
    expect(parseAppearance('classic:soft')).toEqual({ theme: 'classic', mode: 'dark', corners: 'soft' });
  });

  it('retains the old glass dark style', () => {
    expect(parseAppearance('glass:standard')).toEqual({ theme: 'glass', mode: 'dark', corners: 'standard' });
  });

  it('restores the classic light style', () => {
    expect(parseAppearance('classic:standard:light')).toEqual({ theme: 'classic', mode: 'light', corners: 'standard' });
  });

  it('restores independent glass, light and square choices', () => {
    expect(parseAppearance('glass:square:light')).toEqual({ theme: 'glass', mode: 'light', corners: 'square' });
  });

  it('restores system preference and normalizes an invalid style and radius', () => {
    expect(parseAppearance('unknown:nope:system')).toEqual({ theme: 'glass', mode: 'system', corners: 'standard' });
  });
});
