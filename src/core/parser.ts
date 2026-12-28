/*************************************************
 * Комбинаторы для разбора LaTeX.
 *
 * Парсер — это обычная функция от `(input, offset)`: она либо совпадает и
 * возвращает значение вместе с позицией сразу после совпадения, либо сообщает
 * промах — где именно и чего ожидала. Во время разбора ничего не бросается:
 * промах — такие же данные, поэтому альтернатива может откатиться назад, а
 * любой составной парсер безопасно запускать с любой позиции.
 *
 * Единственное исключение — `parse()`: он требует, чтобы вход был прочитан
 * целиком, и превращает промах в `LatexParseError`.
 ************************************************/

/** Парсер не совпал в позиции `at`; `wanted` — что он там ожидал. */
export interface Mismatch {
    readonly hit: false
    readonly at: number
    readonly wanted: string
}

/** Парсер совпал на отрезке `[from, at)` и вернул `value`. */
export interface Matched<T> {
    readonly hit: true
    readonly at: number
    readonly value: T
}

export type Outcome<T> = Matched<T> | Mismatch

type Step<T> = (input: string, at: number) => Outcome<T>

/** Бросается из `Parser#parse`, если вход не удалось прочитать до конца. */
export class LatexParseError extends Error {
    /** Позиция, на которой парсер остановился. */
    readonly at: number
    /** Что он там ожидал. */
    readonly wanted: string

    constructor(text: string, at: number, wanted: string) {
        const where =
            at >= text.length
                ? 'end of input'
                : `${JSON.stringify(text.slice(at, at + 20))} at position ${at}`
        super(`expected ${wanted}, got ${where}`)
        this.name = 'LatexParseError'
        this.at = at
        this.wanted = wanted
    }
}

export class Parser<T> {
    private readonly step: Step<T>

    /**
     * `step` — это и есть парсер: на входе текст и позиция, на выходе либо
     * значение и новая позиция, либо промах. Создавайте парсеры статическими
     * конструкторами и комбинаторами ниже, а не через `new`.
     */
    constructor(step: Step<T>) {
        this.step = step
    }

    /** Читает `input` целиком; при промахе бросает `LatexParseError`. */
    parse(input: unknown): T {
        const text = String(input)
        const head = this.step(text, 0)
        if (!head.hit) throw new LatexParseError(text, head.at, head.wanted)
        if (head.at !== text.length) {
            throw new LatexParseError(text, head.at, 'end of input')
        }
        return head.value
    }

    /** `this`, затем `next`; функция получает значение `this`. */
    then<Q>(next: Parser<Q> | ((value: T) => Parser<Q>)): Parser<Q> {
        return new Parser<Q>((input, at) => {
            const head = this.step(input, at)
            if (!head.hit) return head
            const tail = typeof next === 'function' ? next(head.value) : next
            return tail.step(input, head.at)
        })
    }

    /** Оставляет значение `this`, требует, чтобы `follower` совпал сразу после. */
    skip<Q>(follower: Parser<Q>): Parser<T> {
        return new Parser<T>((input, at) => {
            const head = this.step(input, at)
            if (!head.hit) return head
            const tail = follower.step(input, head.at)
            return tail.hit ? { hit: true, at: tail.at, value: head.value } : tail
        })
    }

    /** `this` или, если не совпал, `alternative`. */
    or<Q>(alternative: Parser<Q>): Parser<T | Q> {
        return new Parser<T | Q>((input, at) => {
            const first = this.step(input, at)
            if (first.hit) return first
            const second = alternative.step(input, at)
            if (second.hit) return second
            // Обе ветки промахнулись: показываем ту, что продвинулась дальше,
            // её сообщение указывает на действительно ошибочный символ.
            return second.at >= first.at ? second : first
        })
    }

    /** Преобразует значение `this`. */
    map<Q>(transform: (value: T) => Q): Parser<Q> {
        return new Parser<Q>((input, at) => {
            const head = this.step(input, at)
            return head.hit
                ? { hit: true, at: head.at, value: transform(head.value) }
                : head
        })
    }

    /** Подменяет значение `this` константой. */
    result<Q>(value: Q): Parser<Q> {
        return new Parser<Q>((input, at) => {
            const head = this.step(input, at)
            return head.hit ? { hit: true, at: head.at, value } : head
        })
    }

    /**
     * Ноль или больше совпадений. Совпадение нулевой длины завершает цикл:
     * иначе позиция не сдвигалась бы никогда и цикл бы не кончился.
     */
    many(): Parser<T[]> {
        return new Parser<T[]>((input, at) => {
            const values: T[] = []
            let cursor = at
            for (;;) {
                const next = this.step(input, cursor)
                if (!next.hit || next.at === cursor) break
                values.push(next.value)
                cursor = next.at
            }
            return { hit: true, at: cursor, value: values }
        })
    }

    /** От `min` до `max` совпадений (ровно `min`, если `max` не указан). */
    times(min: number, max: number = min): Parser<T[]> {
        return new Parser<T[]>((input, at) => {
            const values: T[] = []
            let cursor = at
            let miss: Mismatch = { hit: false, at, wanted: 'more input' }
            while (values.length < max) {
                const next = this.step(input, cursor)
                if (!next.hit) {
                    miss = next
                    break
                }
                values.push(next.value)
                // Совпадение нулевой длины повторять нельзя: останавливаемся.
                if (next.at === cursor) break
                cursor = next.at
            }
            if (values.length < min) return miss
            return { hit: true, at: cursor, value: values }
        })
    }

    /** От нуля до `max` совпадений. */
    atMost(max: number): Parser<T[]> {
        return this.times(0, max)
    }

    /** Не меньше `min` совпадений. */
    atLeast(min: number): Parser<T[]> {
        return new Parser<T[]>((input, at) => {
            const head = this.times(min).step(input, at)
            if (!head.hit) return head
            const tail = this.many().step(input, head.at)
            return tail.hit
                ? {
                      hit: true,
                      at: tail.at,
                      value: head.value.concat(tail.value),
                  }
                : tail
        })
    }

    /** Совпадает с литералом `text`. */
    static string(text: string): Parser<string> {
        const width = text.length
        return new Parser<string>((input, at) =>
            input.startsWith(text, at)
                ? { hit: true, at: at + width, value: text }
                : { hit: false, at, wanted: JSON.stringify(text) }
        )
    }

    /**
     * Совпадает с `pattern` с текущей позиции. Шаблон применяется к остатку
     * строки, поэтому его собственные якоря (`^`) работают как обычно.
     */
    static regex(pattern: RegExp): Parser<string> {
        return new Parser<string>((input, at) => {
            const match = pattern.exec(input.slice(at))
            if (!match) return { hit: false, at, wanted: String(pattern) }
            return { hit: true, at: at + match[0].length, value: match[0] }
        })
    }

    /** Совпадает с пустотой и отдаёт `value`. */
    static succeed<Q>(value: Q): Parser<Q> {
        return new Parser<Q>((_input, at) => ({ hit: true, at, value }))
    }

    /** Никогда не совпадает; `wanted` объясняет, что ожидалось. */
    static fail(wanted: string): Parser<never> {
        return new Parser<never>((_input, at) => ({ hit: false, at, wanted }))
    }

    static letter = Parser.regex(/^[a-z]/i)
    static letters = Parser.regex(/^[a-z]*/i)
    static digit = Parser.regex(/^[0-9]/)
    static digits = Parser.regex(/^[0-9]*/)
    static whitespace = Parser.regex(/^\s+/)
    static optWhitespace = Parser.regex(/^\s*/)

    /** Забирает ровно один символ. */
    static any: Parser<string> = new Parser<string>((input, at) =>
        at < input.length
            ? { hit: true, at: at + 1, value: input.charAt(at) }
            : { hit: false, at, wanted: 'any character' }
    )

    /** Забирает всё, что осталось. */
    static all: Parser<string> = new Parser<string>((input, at) => ({
        hit: true,
        at: input.length,
        value: input.slice(at),
    }))

    /** Совпадает только в конце входа. */
    static eof: Parser<string> = new Parser<string>((input, at) =>
        at === input.length
            ? { hit: true, at, value: '' }
            : { hit: false, at, wanted: 'end of input' }
    )
}
