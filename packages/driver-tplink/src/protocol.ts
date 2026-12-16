/**
 * The "act" protocol of TP-Link's TR-098 style CGI.
 *
 * A request is a list of actions. Each action targets an object id (oid such as
 * LAN_WLAN) at a "stack" address (e.g. "1,2,0,0,0,0" = LAN device 1, WLAN 2).
 *
 * Request body (before encryption):
 *   5&1\r\n                                     <- action types, joined by &
 *   [LAN_WLAN#0,0,0,0,0,0#0,0,0,0,0,0]0,2\r\n   <- [oid#stack#pstack]index,attrCount
 *   enable\r\n
 *   X_TP_Band\r\n
 *   ...
 *
 * Response:
 *   [1,1,0,0,0,0]0       <- stack of the returned object, then the action index
 *   enable=1
 *   [1,2,0,0,0,0]0
 *   enable=0
 *   [error]0             <- 0 = OK, otherwise a TP-Link error code
 */

export const ActType = {
  GET: 1,
  SET: 2,
  ADD: 3,
  DEL: 4,
  /** Get list: all instances of an object. */
  GL: 5,
  /** Get sub-list: all instances below the stack. */
  GS: 6,
  /** Operation, e.g. ACT_REBOOT. */
  OP: 7,
  CGI: 8,
} as const;

export type ActTypeValue = (typeof ActType)[keyof typeof ActType];

export interface Act {
  type: ActTypeValue;
  oid: string;
  stack?: string;
  pstack?: string;
  /** For reads: attribute names (empty = all). For writes: "name=value". */
  attrs?: string[];
}

export const ZERO_STACK = '0,0,0,0,0,0';

export function encodeActs(acts: Act[]): string {
  const types = acts.map((a) => String(a.type)).join('&');
  const body = acts
    .map((a, index) => {
      const attrs = a.attrs ?? [];
      return `[${a.oid}#${a.stack ?? ZERO_STACK}#${a.pstack ?? ZERO_STACK}]${index},${attrs.length}\r\n${attrs.join('\r\n')}\r\n`;
    })
    .join('');
  return `${types}\r\n${body}`;
}

export interface ActObject {
  stack: string;
  attrs: Record<string, string>;
}

export interface ActResponse {
  /** 0 on success. */
  error: number;
  /** Objects grouped by the index of the action that produced them. */
  results: Map<number, ActObject[]>;
}

export function parseActResponse(text: string): ActResponse {
  const results = new Map<number, ActObject[]>();
  let error = -1;
  let current: ActObject | undefined;

  for (const rawLine of text.split('\n')) {
    const line = rawLine.replace(/\r$/, '');
    const errorMatch = /^\[error\](-?\d+)/.exec(line);
    if (errorMatch) {
      error = Number(errorMatch[1]);
      current = undefined;
      continue;
    }
    const header = /^\[(\d+(?:,\d+){5})\](\d+)/.exec(line);
    if (header) {
      current = { stack: header[1]!, attrs: {} };
      const index = Number(header[2]);
      const list = results.get(index) ?? [];
      list.push(current);
      results.set(index, list);
      continue;
    }
    const eq = line.indexOf('=');
    if (current && eq > 0) {
      current.attrs[line.slice(0, eq)] = line.slice(eq + 1);
    }
  }

  return { error, results };
}

/** Known TP-Link CGI error codes. */
export const TpErrors = {
  OK: 0,
  CGI_INVALID_ANSI: 71017,
  USER_PWD_NOT_CORRECT: 71233,
  USER_BAD_REQUEST: 71234,
} as const;

/** Case-insensitive attribute lookup: firmware versions disagree on capitalisation. */
export function attr(obj: ActObject | undefined, ...names: string[]): string | undefined {
  if (!obj) return undefined;
  for (const name of names) {
    if (name in obj.attrs) return obj.attrs[name];
    const key = Object.keys(obj.attrs).find((k) => k.toLowerCase() === name.toLowerCase());
    if (key) return obj.attrs[key];
  }
  return undefined;
}

/** Returns the real attribute name the firmware uses, so writes match reads. */
export function attrName(obj: ActObject | undefined, ...names: string[]): string | undefined {
  if (!obj) return undefined;
  for (const name of names) {
    const key = Object.keys(obj.attrs).find((k) => k.toLowerCase() === name.toLowerCase());
    if (key) return key;
  }
  return undefined;
}
