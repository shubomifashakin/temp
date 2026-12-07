import { checkFileType } from './file-type';

describe('checkFileType', () => {
  it.each([
    ['image/png', 'image/png', { allowed: true, contentType: 'image/png' }],
    ['image/png', 'image/jpeg', { allowed: true, contentType: 'image/jpeg' }],
    ['text/plain', undefined, { allowed: true, contentType: 'text/plain' }],
    ['image/png', undefined, { allowed: false, detected: null }],
    [
      'application/msword',
      'application/x-cfb',
      { allowed: true, contentType: 'application/msword' },
    ],
    [
      'image/png',
      'application/x-cfb',
      { allowed: false, detected: 'application/x-cfb' },
    ],
    [
      'image/png',
      'application/x-msdownload',
      { allowed: false, detected: 'application/x-msdownload' },
    ],
  ])('declared %s, detected %s', (declared, detected, expected) => {
    expect(checkFileType(declared, detected)).toEqual(expected);
  });
});
