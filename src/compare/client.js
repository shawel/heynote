export class CompareClient {
    constructor() { this.pending = null; this.disposed = false }
    run(options) { return this.request({ action: 'compare', options }) }
    exportPatch(left, right, leftName, rightName) { return this.request({ action: 'patch', left, right, leftName, rightName }) }
    request(message) {
        this.cancel()
        return new Promise((resolve, reject) => {
            if (this.disposed) { const error = new Error('Comparison closed'); error.name = 'AbortError'; reject(error); return }
            let worker
            try { worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' }) }
            catch (error) { reject(new Error(`Comparison workers are unavailable: ${error.message}`)); return }
            let finished = false
            const finish = (error, result) => {
                if (finished) return
                finished = true
                clearTimeout(timer)
                worker.terminate()
                if (this.pending?.worker === worker) this.pending = null
                error ? reject(error) : resolve(result)
            }
            const timer = setTimeout(() => finish(new Error('Comparison exceeded 8 seconds. Try smaller inputs.')), 8000)
            this.pending = { worker, cancel: () => { const error = new Error('Comparison cancelled'); error.name = 'AbortError'; finish(error) } }
            worker.onmessage = ({ data }) => finish(data.error ? new Error(data.error) : null, data.result)
            worker.onerror = event => finish(new Error(event.message || 'Unable to compare these inputs.'))
            worker.onmessageerror = () => finish(new Error('Unable to read the comparison result.'))
            try { worker.postMessage(message) } catch (error) { finish(error) }
        })
    }
    cancel() { this.pending?.cancel() }
    dispose() { this.disposed = true; this.cancel() }
}
