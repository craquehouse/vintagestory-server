import { describe, it, expect } from 'vitest';
import { readColor } from './css-colors';

describe('readColor', () => {
  it.each([
    ['orange', '#ffa500'],
    ['AliceBlue', '#f0f8ff'],
    ['yellowgreen', '#9acd32'],
    ['grey', '#808080'],
    ['#abc', '#aabbcc'],
    ['#A1B2C3', '#a1b2c3'],
    ['#AAE0CFBB', '#e0cfbb'], // transparency first, as in the game's own texts
  ])('reads %s', (color, expected) => {
    expect(readColor(color)).toBe(expected);
  });

  it.each([
    '',
    ' red',
    'transparent',
    'rgb(1,2,3)',
    '#ab',
    '#abcd',
    '#abcde',
    'ffa500',
    'toString',
  ])('does not read %j', (color) => {
    expect(readColor(color)).toBeNull();
  });
});
