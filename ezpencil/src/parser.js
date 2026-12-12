// 语法分析：严格按 SPEC 附录 A 的 EBNF 构造递归下降解析器（LL(1)，无回溯）。
import { e } from './errors.js';

const POLY_CTORS = new Set([
  'triangle', 'right_triangle', 'isosceles_triangle', 'equilateral_triangle',
  'rectangle', 'square', 'parallelogram', 'rhombus', 'trapezoid', 'regular_polygon',
]);
const CTORS = new Set([...POLY_CTORS, 'circle', 'point', 'arc']);
const TRANSFORMS = new Set(['rotate', 'reflect', 'translate', 'scale']);
const RELATIONS = new Set(['parallel', 'perpendicular']);
// SPEC §10.2 命名色最小集：单独出现时等价于 color <色>
const NAMED_COLORS = new Set([
  'black', 'white', 'red', 'orange', 'yellow', 'green', 'cyan', 'blue', 'purple', 'brown',
  'gray', 'lightblue', 'lightgray',
]);

export function parse(tokens) {
  return new Parser(tokens).parseProgram();
}

class Parser {
  constructor(tokens) {
    this.toks = tokens;
    this.i = 0;
    this.errors = [];
  }

  peek(k = 0) { return this.toks[this.i + k]; }
  next() { return this.toks[this.i++]; }
  isPunct(t, v) { return t && t.type === 'punct' && t.value === v; }
  isKw(t, kw) { return t && t.type === 'ident' && t.value === kw; }
  atStatementEnd() { const t = this.peek(); return t.type === 'newline' || t.type === 'eof'; }

  expectPunct(v) {
    const t = this.peek();
    if (!this.isPunct(t, v)) throw e('E2001', `期望 "${v}"，实际为 "${t.value}"`, t);
    return this.next();
  }

  expectIdent() {
    const t = this.peek();
    if (t.type !== 'ident') throw e('E2001', `期望名字，实际为 "${t.value}"`, t);
    return this.next();
  }

  skipNewlines() { while (this.peek().type === 'newline') this.next(); }

  skipToStatementEnd() {
    while (!this.atStatementEnd()) this.next();
  }

  parseProgram() {
    const statements = [];
    for (;;) {
      this.skipNewlines();
      if (this.peek().type === 'eof') break;
      const start = this.i;
      try {
        const st = this.parseStatement();
        statements.push(st);
        if (!this.atStatementEnd()) {
          throw e('E2001', `语句后出现多余内容 "${this.peek().value}"`, this.peek());
        }
      } catch (err) {
        this.errors.push(err);
        this.i = start;
        this.skipToStatementEnd();
      }
      this.skipNewlines();
    }
    return { type: 'Program', statements, errors: this.errors };
  }

  parseStatement() {
    const t = this.peek();
    if (t.type === 'pointseq') return this.parseConstraintStmt();
    if (t.type !== 'ident') throw e('E2001', `无法识别的语句起始 "${t.value}"`, t);

    const kw = t.value;
    if (POLY_CTORS.has(kw) || kw === 'circle' || kw === 'point' || kw === 'arc') {
      return this.parseConstruct();
    }
    if (kw === 'mark' || kw === 'label') return this.parseMark();
    if (kw === 'style') return this.parseStyle();
    if (kw === 'view') return this.parseView();
    if (TRANSFORMS.has(kw)) return this.parseTransform();
    if (kw === 'segment' || kw === 'line' || kw === 'ray') return this.parseDraw();
    if (kw === 'angle') return this.parseConstraintStmt();

    // <ident> "=" expr
    const name = this.next();
    this.expectPunct('=');
    const expr = this.parseExpr();
    return { type: 'Derive', name: name.value, expr, tok: name };
  }

  // ---------- 构造 ----------
  parseConstruct() {
    const ctorTok = this.next();
    const ctor = ctorTok.value;
    const nameTok = this.peek();
    let name;
    let vertices = null;
    if (POLY_CTORS.has(ctor)) {
      if (nameTok.type !== 'pointseq') throw e('E2001', `${ctor} 的名字必须是无空格的顶点序列`, nameTok);
      name = nameTok.value;
      vertices = nameTok.names;
      this.next();
    } else {
      if (nameTok.type !== 'ident') throw e('E2001', `${ctor} 的名字必须是标识符`, nameTok);
      name = nameTok.value;
      this.next();
    }

    let specials = [];
    if (this.isPunct(this.peek(), '(')) {
      this.next();
      for (;;) {
        const t = this.peek();
        if (t.type === 'pointseq') {
          specials.push(...t.names);
          this.next();
        } else if (t.type === 'ident') {
          specials.push(t.value);
          this.next();
        } else {
          throw e('E2001', '括号内应为顶点名', t);
        }
        if (this.isPunct(this.peek(), ',')) { this.next(); continue; }
        break;
      }
      this.expectPunct(')');
    }

    let on = null;
    if (this.isKw(this.peek(), 'on')) {
      this.next();
      on = this.parseExpr();
    }

    let cons = [];
    if (this.isPunct(this.peek(), ':')) {
      this.next();
      cons = this.parseConsList();
    }

    return { type: 'Construct', ctor, name, vertices, specials, on, cons, tok: ctorTok };
  }

  parseDraw() {
    const kindTok = this.next();
    const t = this.peek();
    if (t.type !== 'pointseq' || t.names.length !== 2) {
      throw e('E2001', `${kindTok.value} 后必须紧跟两个顶点`, t);
    }
    this.next();
    return { type: 'Draw', kind: kindTok.value, pair: t.names, tok: kindTok };
  }

  parseConsList() {
    const cons = [this.parseConstraint()];
    while (this.isPunct(this.peek(), ',')) {
      this.next();
      cons.push(this.parseConstraint());
    }
    return cons;
  }

  parseConstraint() {
    const t = this.peek();
    if (this.isPunct(t, '\u2220') || this.isKw(t, 'angle')) {
      const ang = this.parseAngleRef();
      this.expectPunct('=');
      const val = this.parseAngleLit();
      return { kind: 'angle', ref: ang, value: val, tok: t };
    }

    const first = this.parseObjref();
    if (this.isPunct(this.peek(), '=')) {
      this.next();
      const rhs = [this.parseEqRhs()];
      while (this.isPunct(this.peek(), '=')) {
        this.next();
        rhs.push(this.parseEqRhs());
      }
      return { kind: 'eq', lhs: first, rhs, tok: t };
    }
    const k = this.peek();
    if (k.type === 'ident' && RELATIONS.has(k.value)) {
      this.next();
      const second = this.parseObjref();
      return { kind: k.value, a: first, b: second, tok: t };
    }
    if (this.isKw(k, 'horizontal') || this.isKw(k, 'vertical')) {
      this.next();
      return { kind: k.value, a: first, tok: t };
    }
    if (this.isKw(k, 'on')) {
      this.next();
      const target = this.parseExpr();
      return { kind: 'on', p: first, target, tok: t };
    }
    throw e('E2001', `无法识别的约束 "${k.value}"`, k);
  }

  parseEqRhs() {
    const t = this.peek();
    if (t.type === 'number' || this.isPunct(t, '-') || this.isPunct(t, '+')) return this.parseExpr();
    return { type: 'ref', ref: this.parseObjref(), tok: t };
  }

  parseConstraintStmt() {
    const cons = [this.parseConstraint()];
    while (this.isPunct(this.peek(), ',')) {
      this.next();
      cons.push(this.parseConstraint());
    }
    return { type: 'ConstraintStmt', cons, tok: cons[0].tok };
  }

  // ---------- 变换 ----------
  parseTransform() {
    const kindTok = this.next();
    const kind = kindTok.value;
    const target = this.parseObjref();
    const out = { type: 'Transform', kind, target, tok: kindTok };

    if (kind === 'rotate') {
      if (!this.isKw(this.peek(), 'by')) throw e('E2101', 'rotate 缺少 by <角度>', this.peek());
      this.next();
      out.angle = this.parseAngleLit();
      const sp = this.peek();
      if (this.isKw(sp, 'clock_w') || this.isKw(sp, 'counterclock_w')) {
        out.spin = sp.value;
        this.next();
      }
      if (!this.isKw(this.peek(), 'about')) throw e('E2101', 'rotate 缺少 about <点>', this.peek());
      this.next();
      out.about = this.parseObjref();
    } else if (kind === 'reflect') {
      if (!this.isKw(this.peek(), 'across')) throw e('E2101', 'reflect 缺少 across <线>', this.peek());
      this.next();
      out.across = this.parseObjref();
    } else if (kind === 'translate') {
      if (!this.isKw(this.peek(), 'by')) throw e('E2101', 'translate 缺少 by <向量>', this.peek());
      this.next();
      out.vector = this.parseVector();
    } else if (kind === 'scale') {
      if (!this.isKw(this.peek(), 'by')) throw e('E2101', 'scale 缺少 by <系数>', this.peek());
      this.next();
      out.factor = this.parseExpr();
      if (!this.isKw(this.peek(), 'about')) throw e('E2101', 'scale 缺少 about <点>', this.peek());
      this.next();
      out.about = this.parseObjref();
    }

    if (this.isKw(this.peek(), 'into')) {
      this.next();
      const t = this.peek();
      if (t.type === 'ident') {
        out.into = [t.value];
        this.next();
      } else if (t.type === 'pointseq') {
        out.into = t.names;
        this.next();
      } else {
        throw e('E2001', 'into 后应为名字', t);
      }
    }
    return out;
  }

  parseVector() {
    this.expectPunct('(');
    const x = this.parseSignedNumber();
    this.expectPunct(',');
    const y = this.parseSignedNumber();
    this.expectPunct(')');
    return { x, y };
  }

  parseSignedNumber() {
    let sign = 1;
    if (this.isPunct(this.peek(), '-')) { this.next(); sign = -1; }
    if (this.isPunct(this.peek(), '+')) this.next();
    const t = this.peek();
    if (t.type !== 'number') throw e('E2001', '期望数值', t);
    this.next();
    return sign * t.value;
  }

  // ---------- 标注 ----------
  parseMark() {
    const head = this.next();
    if (head.value === 'label') {
      const name = this.expectIdent();
      let at = null;
      let text = null;
      if (this.isKw(this.peek(), 'at')) {
        this.next();
        at = this.parseDirection();
      }
      if (this.peek().type === 'string') text = this.next().value;
      return { type: 'Mark', mark: 'label', name: name.value, at, text, tok: head };
    }

    const kindTok = this.peek();
    const kw = kindTok.value;
    if (!['right_angle', 'equal', 'angle', 'length', 'midpoint'].includes(kw)) {
      throw e('E2001', `未知标注 "${kw}"`, kindTok);
    }
    this.next();

    if (kw === 'right_angle') {
      if (!this.isKw(this.peek(), 'at')) throw e('E2101', 'mark right_angle 缺少 at <顶点>', this.peek());
      this.next();
      const at = this.expectIdent().value;
      let between = null;
      if (this.isKw(this.peek(), 'between')) {
        this.next();
        between = [this.parseObjref(), null];
        this.expectPunct(',');
        between[1] = this.parseObjref();
      }
      return { type: 'Mark', mark: kw, at, between, tok: kindTok };
    }

    if (kw === 'midpoint') {
      if (!this.isKw(this.peek(), 'of')) throw e('E2101', 'mark midpoint 缺少 of', this.peek());
      this.next();
      const of = this.parseObjref();
      return { type: 'Mark', mark: kw, of, tok: kindTok };
    }

    if (kw === 'angle') {
      let ref;
      const p = this.peek();
      if (this.isPunct(p, '\u2220') || this.isKw(p, 'angle')) {
        ref = this.parseAngleRef();
      } else if (p.type === 'pointseq') { this.next(); ref = { names: p.names }; }
      else if (p.type === 'ident') { this.next(); ref = { names: [p.value] }; }
      else throw e('E2001', 'mark angle 缺少顶点', p);
      let value = null;
      if (this.isPunct(this.peek(), ',')) {
        this.next();
        value = this.parseAngleLit();
      }
      return { type: 'Mark', mark: kw, ref, value, tok: kindTok };
    }

    // equal / length：逗号分隔的对象或文本
    const items = [];
    for (;;) {
      if (this.peek().type === 'string') {
        items.push({ text: this.next().value });
      } else if (kw === 'length' && this.peek().type === 'number') {
        items.push({ angle: this.parseAngleLit() });
      } else if (this.isPunct(this.peek(), '\u2220') || this.isKw(this.peek(), 'angle')) {
        items.push({ angleRef: this.parseAngleRef() });
      } else {
        items.push({ ref: this.parseObjref() });
      }
      if (this.isPunct(this.peek(), ',')) { this.next(); continue; }
      break;
    }
    return { type: 'Mark', mark: kw, items, tok: kindTok };
  }

  parseDirection() {
    const t = this.peek();
    if (t.type === 'string') { this.next(); return t.value; }
    if (t.type === 'ident') { this.next(); return t.value; }
    if (t.type === 'number') return String(this.parseAngleLit());
    throw e('E2001', '期望标签方位', t);
  }

  // ---------- 样式 / 视图 ----------
  parseStyle() {
    const head = this.next();
    const target = this.parseObjref();
    this.expectPunct(':');
    const props = [];
    for (;;) {
      props.push(this.parseStyleProp());
      if (this.isPunct(this.peek(), ',')) { this.next(); continue; }
      break;
    }
    return { type: 'Style', target, props, tok: head };
  }

  parseStyleProp() {
    const t = this.peek();
    // 颜色字面量 / 命名色 / rgb(a) 单独出现，等价于 color <色>（SPEC §10.2 示例形式）
    if (t.type === 'color') {
      this.next();
      return { name: 'color', value: t.value };
    }
    if (t.type === 'ident' && (NAMED_COLORS.has(t.value) || t.value === 'rgb' || t.value === 'rgba')) {
      return { name: 'color', value: this.parseColor() };
    }
    if (t.type !== 'ident') throw e('E2001', '期望样式属性名', t);

    const name = t.value;
    this.next();
    let value = true;
    if (name === 'color' || name === 'fill') {
      value = this.parseColor();
    } else if (name === 'width' || name === 'opacity' || name === 'point_size') {
      value = this.expectNumber();
    } else if (name === 'dash') {
      const d = this.expectIdent();
      if (!['solid', 'dashed', 'dotted', 'dashdot'].includes(d.value)) {
        throw e('E2001', `未知线型 "${d.value}"`, d);
      }
      value = d.value;
    } else if (name === 'hidden') {
      value = true;
    } else {
      throw e('E2001', `未知样式属性 "${name}"`, t);
    }
    return { name, value };
  }

  parseColor() {
    const t = this.peek();
    if (t.type === 'color') { this.next(); return t.value; }
    if (t.type === 'ident' && t.value === 'rgb') {
      this.next();
      this.expectPunct('(');
      const c = [this.expectNumber(), null, null];
      this.expectPunct(',');
      c[1] = this.expectNumber();
      this.expectPunct(',');
      c[2] = this.expectNumber();
      this.expectPunct(')');
      return c;
    }
    if (t.type === 'ident' && t.value === 'rgba') {
      this.next();
      this.expectPunct('(');
      const c = [this.expectNumber(), null, null, null];
      this.expectPunct(',');
      c[1] = this.expectNumber();
      this.expectPunct(',');
      c[2] = this.expectNumber();
      this.expectPunct(',');
      c[3] = this.expectNumber();
      this.expectPunct(')');
      return { rgba: c };
    }
    if (t.type === 'ident') { this.next(); return t.value; }
    throw e('E2001', '期望颜色', t);
  }

  expectNumber() {
    const t = this.peek();
    let sign = 1;
    if (this.isPunct(t, '-')) { this.next(); sign = -1; }
    const n = this.peek();
    if (n.type !== 'number') throw e('E2001', '期望数值', n);
    this.next();
    return sign * n.value;
  }

  parseView() {
    const head = this.next();
    this.expectPunct(':');
    const props = [];
    for (;;) {
      const t = this.peek();
      if (t.type !== 'ident') throw e('E2001', '期望视图属性', t);
      this.next();
      switch (t.value) {
        case 'fit':
          props.push({ name: 'mode', value: 'fit' });
          break;
        case 'scale':
          props.push({ name: 'scale', value: this.expectNumber() });
          break;
        case 'grid':
        case 'axes': {
          const v = this.expectIdent();
          props.push({ name: t.value, value: v.value === 'on' });
          break;
        }
        case 'window': {
          const ranges = [];
          for (;;) {
            const axis = this.expectIdent();
            if (axis.value !== 'x' && axis.value !== 'y') {
              throw e('E2001', 'window 只接受 x / y', axis);
            }
            const a = this.expectNumber();
            this.expectPunct('..');
            const b = this.expectNumber();
            ranges.push({ axis: axis.value, a, b });
            if (this.isPunct(this.peek(), ',')) {
              const save = this.i;
              this.next();
              const nt = this.peek();
              if (nt.type === 'ident' && (nt.value === 'x' || nt.value === 'y')) continue;
              this.i = save;
            }
            break;
          }
          props.push({ name: 'window', value: ranges });
          break;
        }
        default:
          throw e('E2001', `未知视图属性 "${t.value}"`, t);
      }
      if (this.isPunct(this.peek(), ',')) { this.next(); continue; }
      break;
    }
    return { type: 'View', props, tok: head };
  }

  // ---------- 引用与表达式 ----------
  parseObjref() {
    const t = this.peek();
    if (t.type === 'ident' && ['line', 'ray', 'segment'].includes(t.value)) {
      const carrier = t.value;
      this.next();
      const p = this.peek();
      if (p.type !== 'pointseq' || p.names.length !== 2) {
        throw e('E2001', `${carrier} 后必须紧跟两个顶点`, p);
      }
      this.next();
      return { kind: 'carrier', carrier, a: p.names[0], b: p.names[1] };
    }
    if (t.type === 'pointseq') {
      this.next();
      return { kind: 'pair', names: t.names };
    }
    if (t.type === 'ident') {
      this.next();
      return { kind: 'name', name: t.value };
    }
    throw e('E2001', `期望对象引用，实际为 "${t.value}"`, t);
  }

  parseAngleRef() {
    const t = this.peek();
    if (this.isPunct(t, '\u2220')) {
      this.next();
      const p = this.peek();
      if (p.type === 'pointseq') { this.next(); return { names: p.names }; }
      if (p.type === 'ident') { this.next(); return { names: [p.value] }; }
      throw e('E2001', '∠ 后应为顶点', p);
    }
    if (this.isKw(t, 'angle')) {
      this.next();
      const p = this.peek();
      if (p.type === 'pointseq') { this.next(); return { names: p.names }; }
      if (p.type === 'ident') { this.next(); return { names: [p.value] }; }
      throw e('E2001', 'angle 后应为顶点', p);
    }
    throw e('E2001', '期望角度引用', t);
  }

  parseAngleLit() {
    const t = this.peek();
    let sign = 1;
    if (this.isPunct(t, '-')) { this.next(); sign = -1; }
    const n = this.peek();
    if (n.type !== 'number') throw e('E2001', '期望角度数值', n);
    this.next();
    let unit = 'deg';
    const u = this.peek();
    if (this.isPunct(u, '\u00b0')) { this.next(); unit = 'deg'; }
    else if (u.type === 'ident' && (u.value === 'deg' || u.value === 'rad')) {
      unit = u.value;
      this.next();
    }
    return { value: sign * n.value, unit };
  }

  parseExpr() { return this.parseMeet(); }

  parseMeet() {
    let left = this.parseAdditive();
    while (this.isKw(this.peek(), 'meet')) {
      this.next();
      const right = this.parseAdditive();
      left = { type: 'meet', a: left, b: right };
    }
    return left;
  }

  parseAdditive() {
    let left = this.parseTerm();
    while (this.isPunct(this.peek(), '+') || this.isPunct(this.peek(), '-')) {
      const op = this.next().value;
      const right = this.parseTerm();
      left = { type: 'bin', op, a: left, b: right };
    }
    return left;
  }

  parseTerm() {
    let left = this.parseUnary();
    while (this.isPunct(this.peek(), '*') || this.isPunct(this.peek(), '/')) {
      const op = this.next().value;
      const right = this.parseUnary();
      left = { type: 'bin', op, a: left, b: right };
    }
    return left;
  }

  parseUnary() {
    if (this.isPunct(this.peek(), '-')) {
      this.next();
      return { type: 'neg', a: this.parseUnary() };
    }
    if (this.isPunct(this.peek(), '+')) {
      this.next();
      return this.parseUnary();
    }
    return this.parsePrimary();
  }

  parsePrimary() {
    const t = this.peek();

    if (t.type === 'number') {
      const n = this.next();
      let unit = null;
      const u = this.peek();
      if (this.isPunct(u, '\u00b0')) { this.next(); unit = 'deg'; }
      else if (u.type === 'ident' && (u.value === 'deg' || u.value === 'rad')) { this.next(); unit = u.value; }
      return unit ? { type: 'angle_lit', value: n.value, unit } : { type: 'num', value: n.value };
    }
    if (t.type === 'color') {
      this.next();
      return { type: 'color', value: t.value };
    }
    if (t.type === 'string') {
      this.next();
      return { type: 'str', value: t.value };
    }
    if (this.isPunct(t, 'π')) {
      this.next();
      return { type: 'num', value: Math.PI };
    }
    if (this.isPunct(t, '(')) {
      this.next();
      const ex = this.parseExpr();
      this.expectPunct(')');
      return ex;
    }
    if (t.type === 'ident') {
      // 常量
      if (t.value === 'pi') { this.next(); return { type: 'num', value: Math.PI }; }
      // 取承载直线
      if (['line', 'ray', 'segment'].includes(t.value) && this.peek(1).type === 'pointseq') {
        return { type: 'ref', ref: this.parseObjref() };
      }
      // 函数调用
      if (this.isPunct(this.peek(1), '(')) {
        const name = t.value;
        this.next();
        this.next();
        const args = [];
        if (!this.isPunct(this.peek(), ')')) {
          for (;;) {
            args.push(this.parseArg());
            if (this.isPunct(this.peek(), ',')) { this.next(); continue; }
            break;
          }
        }
        this.expectPunct(')');
        return { type: 'call', name, args, tok: t };
      }
      // 角度引用 angle X
      if (t.value === 'angle') {
        return { type: 'angle_ref', ref: this.parseAngleRef() };
      }
      return { type: 'ref', ref: this.parseObjref(), tok: t };
    }
    if (t.type === 'pointseq') {
      return { type: 'ref', ref: this.parseObjref(), tok: t };
    }
    if (this.isPunct(t, '\u2220')) {
      return { type: 'angle_ref', ref: this.parseAngleRef() };
    }
    throw e('E2001', `期望表达式，实际为 "${t.value}"`, t);
  }

  parseArg() {
    const t = this.peek();
    if (t.type === 'ident' && this.isPunct(this.peek(1), '->')) {
      this.next();
      this.next();
      const target = this.parseExpr();
      return { type: 'proj', point: t.value, target, tok: t };
    }
    if (t.type === 'ident' && this.isKw(this.peek(1), 'in')) {
      this.next();
      this.next();
      const p = this.peek();
      if (p.type !== 'pointseq' && p.type !== 'ident') throw e('E2001', 'in 后应为多边形', p);
      this.next();
      return { type: 'in', point: t.value, poly: p.value, tok: t };
    }
    return this.parseExpr();
  }
}
