// EZPencil 统一错误类型。代码分配见 SPEC §11.2。
export class EzError extends Error {
  constructor(code, message, line = 0, col = 0) {
    super(message);
    this.name = 'EzError';
    this.code = code;
    this.line = line;
    this.col = col;
  }

  format(file = 'src.ezp') {
    return `${file}:${this.line}:${this.col}: error ${this.code}: ${this.message}`;
  }
}

// 从词法记号构造错误，便于统一定位
export function e(code, message, tok) {
  return new EzError(code, message, tok ? tok.line : 0, tok ? tok.col : 0);
}
