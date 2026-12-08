/** 内部APIが返すノード。実際のレスポンスで使うフィールドだけ型にしている */
export interface DriveNode {
  id: string;
  name: string;
  kind: string; // 'FILE' | 'FOLDER' | 'VISUAL_COLLECTION' など
  parents: string[];
  status?: string;
  createdDate?: string;
  modifiedDate?: string;
  ownerId?: string;
  isRoot?: boolean;
  tempLink?: string;
  contentProperties?: {
    size?: number;
    extension?: string;
    contentType?: string;
    contentDate?: string;
    image?: {
      make?: string;
      model?: string;
      dateTimeOriginal?: string;
      width?: number;
      height?: number;
    };
    video?: {
      width?: number;
      height?: number;
      duration?: number;
    };
  };
}

export interface NodePage {
  items: DriveNode[];
  /** レスポンスにあった総件数。なければ undefined */
  count?: number;
  /** 次のページの位置。なければ終わり */
  next?: Cursor;
  /** offset の上限（9999）で打ち切った */
  truncated?: boolean;
}

export type Cursor = { offset: number } | { token: string };

/** ログ用：中身（名前や ID）を出さずに形だけを表す */
export function shapeOf(v: unknown): string {
  if (Array.isArray(v)) return `array(${v.length})`;
  if (v && typeof v === 'object') return `{${Object.keys(v).join(',')}}`;
  return v === null ? 'null' : typeof v;
}

export class ApiShapeError extends Error {
  constructor(what: string, public readonly sample?: unknown) {
    super(`想定外のレスポンス: ${what}`);
    this.name = 'ApiShapeError';
  }
}

export class HttpError extends Error {
  constructor(public readonly status: number, public readonly body: string) {
    super(`HTTP ${status}`);
    this.name = 'HttpError';
  }
}

export class RequestTimeoutError extends Error {
  constructor() {
    super('タイムアウトしました');
    this.name = 'RequestTimeoutError';
  }
}

export function isFolder(n: Pick<DriveNode, 'kind'>): boolean {
  return n.kind === 'FOLDER';
}

/** レスポンスのノードが最低限の形をしているか */
export function isNodeLike(v: unknown): v is DriveNode {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return typeof o.id === 'string' && typeof o.kind === 'string' && (o.name === undefined || typeof o.name === 'string');
}

/** {data: [...]} の形を確かめ、name と parents を補ったノード配列にする */
export function parseNodeList(json: unknown, what: string): { data: DriveNode[]; count?: number; nextToken?: string } {
  if (!json || typeof json !== 'object') throw new ApiShapeError(`${what}: オブジェクトではない`, json);
  const o = json as Record<string, unknown>;
  if (!Array.isArray(o.data)) throw new ApiShapeError(`${what}: data が配列ではない`, json);
  const data: DriveNode[] = [];
  for (const raw of o.data) {
    if (!isNodeLike(raw)) throw new ApiShapeError(`${what}: ノードに id/kind がない`, raw);
    data.push(normalizeNode(raw));
  }
  const count = typeof o.count === 'number' ? o.count : undefined;
  const nextToken = typeof o.nextToken === 'string' && o.nextToken ? o.nextToken : undefined;
  return { data, count, nextToken };
}

export function normalizeNode(raw: DriveNode): DriveNode {
  return {
    ...raw,
    name: typeof raw.name === 'string' ? raw.name : '',
    parents: Array.isArray(raw.parents) ? raw.parents.filter((p): p is string => typeof p === 'string') : [],
  };
}

export function parseSingleNode(json: unknown, what: string): DriveNode {
  if (!isNodeLike(json)) throw new ApiShapeError(`${what}: ノードの形ではない`, json);
  return normalizeNode(json);
}
