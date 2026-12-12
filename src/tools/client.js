export function startTool(id, inputs, options, timeout = 15000) {
    const worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' })
    let cancel
    const promise = new Promise((resolve, reject) => {
        let finished = false
        const finish = (error, results) => {
            if (finished) return
            finished = true
            clearTimeout(timer)
            worker.terminate()
            error ? reject(new Error(error)) : resolve(results)
        }
        const timer = setTimeout(() => finish('This tool exceeded 15 seconds. Try a smaller input or a simpler expression.'), timeout)
        cancel = () => finish('Cancelled')
        worker.onmessage = ({ data }) => finish(data.error, data.results)
        worker.onerror = event => finish(event.message || 'Unable to run this tool')
        worker.postMessage({ id, inputs, options })
    })
    return { promise, cancel: () => cancel?.() }
}
