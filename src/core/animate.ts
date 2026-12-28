/*********************************************
 * Анимация по времени для эффектов, которые не выразить CSS-переходом
 * (сейчас это горизонтальная прокрутка редактируемых полей).
 *********************************************/

/** Ручка запущенной анимации. */
export interface Animation {
    /** Останавливает анимацию: коллбэк больше не вызывается. */
    cancel(): void
}

/** Запрашивает `callback` на следующем кадре, а вне браузера — по таймеру. */
function requestFrame(callback: (timestamp: number) => void): number {
    if (typeof requestAnimationFrame === 'function') {
        return requestAnimationFrame(callback)
    }
    return setTimeout(() => callback(Date.now()), 13) as unknown as number
}

/** Отменяет кадр, запрошенный через `requestFrame`. */
function dropFrame(handle: number): void {
    if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(handle)
    else clearTimeout(handle)
}

/** Часы в миллисекундах, которые не идут назад (в отличие от `Date.now`). */
function elapsed(): number {
    return typeof performance !== 'undefined' &&
        typeof performance.now === 'function'
        ? performance.now()
        : Date.now()
}

/**
 * Запускает анимацию длительностью `duration` мс и сообщает её прогресс.
 *
 * `onFrame(progress)` получает значения в `(0, 1]`; последний вызов всегда
 * получает ровно `1`, так что конечное состояние можно нарисовать без своего
 * таймера. Прогресс строго возрастает: кадр, пришедший слишком рано,
 * пропускается, а не двигает состояние назад.
 *
 * Нулевая или отрицательная `duration` означает «без анимации»:
 * `onFrame(1)` вызывается синхронно.
 *
 * Кадры запрашиваются здесь, а не вызывающим кодом — ему остаётся только
 * сохранить возвращённую ручку с `cancel()`.
 */
export function animate(
    duration: number,
    onFrame: (progress: number) => void
): Animation {
    if (!(duration > 0)) {
        onFrame(1)
        return { cancel() {} }
    }

    const startedAt = elapsed()
    let reported = 0
    let handle: number | undefined
    let stopped = false

    const stop = () => {
        stopped = true
        if (handle !== undefined) dropFrame(handle)
        handle = undefined
    }

    const tick = () => {
        handle = undefined
        const progress = Math.min(1, (elapsed() - startedAt) / duration)
        if (progress > reported) {
            reported = progress
            onFrame(progress)
        }
        if (!stopped && reported < 1) handle = requestFrame(tick)
    }

    handle = requestFrame(tick)

    return { cancel: stop }
}
