// 词法分析器：SPEC §2 / 附录 A 的「词法层」。
import { e } from './errors.js';

const PRIMES = new Set(['\u2032', "'"]); // ′ 与 ASCII 撇号
const PUNCT2 = ['->', '..'];
const PUNCT1 = ['(', ')', '[', ']', ',', ':', ';', '=', '.', '\u2220', '\u00b0', '\u2225', '\u22a5', '+', '-', '*', '/', '\u03c0'];

function isDigit(c) {
  return c >= '0' && c <= '9';
}
function isUpper(c) {
  return c >= 'A' && c <= 'Z';
}
function isLetter(c) {
  if (!c) return false;
  return /[\p{L}_]/u.test(c);
}
function isWordChar(c) {
  if (!c) return false;
  return /[\p{L}\p{N}_]/u.test(c) || PRIMES.has(c);
}

export function tokenize(src) {
  const tokens = [];
  let i = 0;
  let line = 1;
  let col = 1;
  const n = src.length;

  const push = (type, value, l, c, extra) => {
    const tok = { type, value, line: l, col: c };
    if (extra) Object.assign(tok, extra);
    tokens.push(tok);
  };
  const advance = (k = 1) => {
    for (let j = 0; j < k; j++) {
      if (src[i] === '\n') {
        line++;
        col = 1;
      } else {
        col++;
      }
      i++;
    }
  };

  if (src.charCodeAt(0) === 0xfeff) advance();

  while (i < n) {
    const c = src[i];

    if (c === '\r') {
      advance();
      continue;
    }
    if (c === '\n' || c === ';') {
      push('newline', c, line, col);
      advance();
      continue;
    }
    if (c === ' ' || c === '\t' || c === '\f') {
      advance();
      continue;
    }

    // 续行：反斜杠 + 换行
    if (c === '\\' && (src[i + 1] === '\n' || src[i + 1] === '\r')) {
      advance();
      while (i < n && (src[i] === '\n' || src[i] === '\r')) {
        if (src[i] === '\n') {
          // 续行不产生语句分隔，但行号要前进
          line++;
          col = 1;
          i++;
        } else {
          i++;
        }
      }
      continue;
    }

    // 注释
    if (c === '/' && src[i + 1] === '/') {
      while (i < n && src[i] !== '\n') advance();
      continue;
    }
    if (c === '/' && src[i + 1] === '*') {
      const sl = line;
      const sc = col;
      advance(2);
      let closed = false;
      while (i < n) {
        if (src[i] === '*' && src[i + 1] === '/') {
          advance(2);
          closed = true;
          break;
        }
        advance();
      }
      if (!closed) throw e('E1002', '块注释未闭合', { line: sl, col: sc });
      continue;
    }

    // 字符串
    if (c === '"') {
      const sl = line;
      const sc = col;
      advance();
      let out = '';
      let closed = false;
      while (i < n) {
        if (src[i] === '"') {
          advance();
          closed = true;
          break;
        }
        if (src[i] === '\\' && src[i + 1] === '"') {
          out += '"';
          advance(2);
          continue;
        }
        if (src[i] === '\n') break;
        out += src[i];
        advance();
      }
      if (!closed) throw e('E1002', '字符串未闭合', { line: sl, col: sc });
      push('string', out, sl, sc);
      continue;
    }

    // 颜色字面量 #RRGGBB
    if (c === '#') {
      const hex = src.slice(i + 1, i + 7);
      if (/^[0-9a-fA-F]{6}$/.test(hex)) {
        push('color', '#' + hex.toUpperCase(), line, col);
        advance(7);
        continue;
      }
      throw e('E1001', '非法字符 "#"（颜色需为 #RRGGBB）', { line, col });
    }

    // 数字
    if (isDigit(c)) {
      const sl = line;
      const sc = col;
      let s = '';
      while (i < n && isDigit(src[i])) {
        s += src[i];
        advance();
      }
      if (src[i] === '.' && isDigit(src[i + 1])) {
        s += '.';
        advance();
        while (i < n && isDigit(src[i])) {
          s += src[i];
          advance();
        }
      }
      push('number', Number(s), sl, sc);
      continue;
    }

    // 标识符 / 点序列
    if (isLetter(c)) {
      const sl = line;
      const sc = col;
      let s = '';
      while (i < n && isWordChar(src[i])) {
        s += src[i];
        advance();
      }
      const point = splitPointSeq(s);
      if (point) {
        push('pointseq', s, sl, sc, { names: point });
      } else {
        push('ident', s, sl, sc);
      }
      continue;
    }

    // 双字符标点
    const two = src.slice(i, i + 2);
    if (PUNCT2.includes(two)) {
      push('punct', two, line, col);
      advance(2);
      continue;
    }
    if (PUNCT1.includes(c)) {
      push('punct', c, line, col);
      advance();
      continue;
    }

    throw e('E1001', `非法字符 "${c}"`, { line, col });
  }

  push('eof', null, line, col);
  return tokens;
}

// 连续 >=2 个大写字母（可带撇号）不加空格 → 点序列
function splitPointSeq(s) {
  if (!/[A-Z]/.test(s)) return null;
  const parts = s.match(/[A-Z][\u2032']?/g);
  if (!parts) return null;
  if (parts.join('') !== s) return null;
  if (parts.length < 2) return null;
  return parts;
}
