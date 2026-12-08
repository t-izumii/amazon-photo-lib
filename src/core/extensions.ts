/**
 * 拡張子の分類表。あとから足すときはここだけ直す。
 * 比較は小文字で行うので、ここも小文字で書く。
 */
export const RAW_EXTENSIONS = [
  'nef', 'nrw', 'cr2', 'cr3', 'crw', 'arw', 'srf', 'sr2', 'orf', 'dng',
  'raf', 'rw2', 'pef', 'srw', 'erf', 'mrw', 'kdc', '3fr', 'iiq',
] as const;

export const JPG_EXTENSIONS = ['jpg', 'jpeg'] as const;

/** 動画とみなす拡張子（サムネイルだけ出し、再生は元の画面にまかせる） */
export const VIDEO_EXTENSIONS = ['mp4', 'mov', 'm4v', 'avi', 'mts', 'm2ts', '3gp', 'mkv', 'wmv'] as const;
