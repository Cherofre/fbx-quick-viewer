const path = require('path');

function createUpdateLogger(options) {
    const {
        fs,
        logPath,
        isPackaged = false,
        consoleObject = console,
        maxLogBytes = 1024 * 1024
    } = options;

    function writeToDevelopmentConsole(level, values) {
        if (isPackaged) return;
        const method = level === 'ERROR' ? 'error' : level === 'WARN' ? 'warn' : 'log';
        try {
            consoleObject[method](...values);
        } catch (error) {
            // A detached development process may lose its terminal while shutting down.
        }
    }

    function write(level, values) {
        const message = values.map(value => {
            if (value instanceof Error) return value.stack || value.message;
            if (typeof value === 'string') return value;
            try { return JSON.stringify(value); } catch (error) { return String(value); }
        }).join(' ');
        const line = `${new Date().toISOString()} [${level}] ${message}\n`;

        try {
            fs.mkdirSync(path.dirname(logPath), { recursive: true });
            if (fs.existsSync(logPath) && fs.statSync(logPath).size > maxLogBytes) {
                const oldLogPath = `${logPath}.old`;
                if (fs.existsSync(oldLogPath)) fs.unlinkSync(oldLogPath);
                fs.renameSync(logPath, oldLogPath);
            }
            fs.appendFileSync(logPath, line, 'utf8');
        } catch (error) {
            writeToDevelopmentConsole('ERROR', ['Failed to write update log:', error]);
        }

        writeToDevelopmentConsole(level, values);
    }

    return {
        info: (...values) => write('INFO', values),
        warn: (...values) => write('WARN', values),
        error: (...values) => write('ERROR', values),
        debug: (...values) => write('DEBUG', values)
    };
}

module.exports = { createUpdateLogger };
