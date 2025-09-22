(() => {
    const storageKeys = {
        messages: "wsPad.messages",
        targetUrl: "wsPad.targetUrl"
    };

    const dom = {
        connectionForm: document.getElementById("connectionForm"),
        targetUrl: document.getElementById("targetUrl"),
        connectButton: document.getElementById("connectButton"),
        disconnectButton: document.getElementById("disconnectButton"),
        connectionStatus: document.getElementById("connectionStatus"),
        registerForm: document.getElementById("registerForm"),
        messageTitle: document.getElementById("messageTitle"),
        messageBody: document.getElementById("messageBody"),
        clearRegisterForm: document.getElementById("clearRegisterForm"),
        messageList: document.getElementById("messageList"),
        messagesEmpty: document.getElementById("messagesEmpty"),
        exportButton: document.getElementById("exportButton"),
        importButton: document.getElementById("importButton"),
        importFile: document.getElementById("importFile"),
        manualMessage: document.getElementById("manualMessage"),
        manualSend: document.getElementById("manualSend"),
        logList: document.getElementById("logList"),
        clearLog: document.getElementById("clearLog"),
        messageTemplate: document.getElementById("messageTemplate")
    };

    let socket = null;
    let messages = [];

    const EXPORT_VERSION = 1;

    const logTypes = {
        OUT: "送信",
        IN: "受信",
        INFO: "情報",
        ERROR: "エラー"
    };

    function loadState() {
        try {
            const savedMessages = localStorage.getItem(storageKeys.messages);
            const raw = savedMessages ? JSON.parse(savedMessages) : [];
            if (Array.isArray(raw)) {
                messages = raw
                    .map(upgradeMessageEntry)
                    .filter(Boolean);
            } else {
                messages = [];
            }
        } catch (error) {
            console.warn("Failed to load messages from storage", error);
            messages = [];
        }

        try {
            const savedUrl = localStorage.getItem(storageKeys.targetUrl);
            if (savedUrl) {
                dom.targetUrl.value = savedUrl;
            }
        } catch (error) {
            console.warn("Failed to load target URL", error);
        }

        renderMessages();
    }

    function persistMessages() {
        localStorage.setItem(storageKeys.messages, JSON.stringify(messages));
    }

    function updateConnectionStatus(text, state) {
        dom.connectionStatus.textContent = text;
        dom.connectionStatus.dataset.state = state;
    }

    function makeId() {
        return `${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    }

    function parseLines(raw) {
        if (typeof raw !== "string") {
            return [];
        }
        return raw
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean);
    }

    function upgradeMessageEntry(entry) {
        if (!entry || typeof entry !== "object") {
            return null;
        }

        const rawLines = Array.isArray(entry.lines)
            ? entry.lines.map((line) => (typeof line === "string" ? line : String(line)))
            : [];

        const linesFromArray = rawLines.filter((line) => line.trim().length > 0);
        const linesFromBody = parseLines(typeof entry.body === "string" ? entry.body : "");
        const lines = linesFromArray.length ? linesFromArray : linesFromBody;

        if (!lines.length) {
            return null;
        }

        const titleInput = typeof entry.title === "string" ? entry.title : "";

        return {
            id: entry.id || makeId(),
            title: buildTitle(titleInput, lines),
            lines,
            body: lines.join("\n")
        };
    }

    function renderMessages() {
        dom.messageList.innerHTML = "";
        if (!messages.length) {
            dom.messagesEmpty.style.display = "block";
            return;
        }
        dom.messagesEmpty.style.display = "none";

        for (const message of messages) {
            const node = dom.messageTemplate.content.firstElementChild.cloneNode(true);
            node.dataset.id = message.id;
            node.querySelector(".message-title").textContent = message.title;
            node.querySelector(".message-body").textContent = getMessageLines(message).join("\n");

            node.querySelector(".send").addEventListener("click", () => sendStoredMessage(message));
            node.querySelector(".delete").addEventListener("click", () => deleteMessage(message.id));

            dom.messageList.appendChild(node);
        }
    }

    function logEvent(type, payload) {
        const item = document.createElement("li");
        item.className = "log-entry";
        const meta = document.createElement("div");
        meta.className = "log-meta";
        const timestamp = new Date().toLocaleTimeString();
        meta.textContent = `${timestamp} ${type}`;

        const body = document.createElement("pre");
        body.textContent = payload;

        item.appendChild(meta);
        item.appendChild(body);

        dom.logList.prepend(item);
    }

    function isSocketOpen() {
        return socket && socket.readyState === WebSocket.OPEN;
    }

    function requireOpenSocket() {
        if (!isSocketOpen()) {
            logEvent(logTypes.ERROR, "接続されていません。先にWebSocketへ接続してください。");
            return false;
        }
        return true;
    }

    function getMessageLines(message) {
        if (!message) {
            return [];
        }
        if (Array.isArray(message.lines) && message.lines.length) {
            return message.lines;
        }
        if (typeof message.body === "string") {
            return parseLines(message.body);
        }
        return [];
    }

    function composeExportPayload() {
        return {
            version: EXPORT_VERSION,
            exportedAt: new Date().toISOString(),
            targetUrl: dom.targetUrl.value.trim(),
            messages
        };
    }

    function exportState() {
        try {
            const payload = composeExportPayload();
            const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
            const fileName = `ws-pad-export-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
            const url = URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            link.download = fileName;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            setTimeout(() => URL.revokeObjectURL(url), 0);
            logEvent(logTypes.INFO, "エクスポートファイルを作成しました。");
        } catch (error) {
            logEvent(logTypes.ERROR, `エクスポートに失敗しました: ${error}`);
        }
    }

    function triggerImport() {
        if (!dom.importFile) {
            return;
        }
        dom.importFile.value = "";
        dom.importFile.click();
    }

    function parseImportedPayload(rawText) {
        const text = typeof rawText === "string" ? rawText : String(rawText || "");
        if (!text.trim()) {
            throw new Error("ファイルが空です。");
        }

        let data;
        try {
            data = JSON.parse(text);
        } catch (error) {
            throw new Error("JSONのパースに失敗しました。");
        }

        const payload = data && typeof data === "object" && data.data && typeof data.data === "object"
            ? data.data
            : data;

        const targetUrl = typeof payload.targetUrl === "string" ? payload.targetUrl : "";
        const rawMessages = Array.isArray(payload.messages) ? payload.messages : [];
        const upgraded = rawMessages
            .map(upgradeMessageEntry)
            .filter(Boolean);

        return {
            targetUrl,
            messages: upgraded
        };
    }

    function applyImportedState(state) {
        if (typeof state.targetUrl === "string") {
            dom.targetUrl.value = state.targetUrl;
            if (state.targetUrl) {
                localStorage.setItem(storageKeys.targetUrl, state.targetUrl);
            } else {
                localStorage.removeItem(storageKeys.targetUrl);
            }
        }

        messages = Array.isArray(state.messages) ? state.messages : [];
        persistMessages();
        renderMessages();

        const count = messages.length;
        const summary = state.targetUrl
            ? `URLとメッセージ (${count}件) をインポートしました。`
            : `メッセージ (${count}件) をインポートしました。`;
        logEvent(logTypes.INFO, summary);
    }

    function handleImportFile(event) {
        const file = event.target.files && event.target.files[0];
        if (!file) {
            return;
        }

        const reader = new FileReader();
        reader.onload = () => {
            try {
                const state = parseImportedPayload(reader.result);
                applyImportedState(state);
            } catch (error) {
                logEvent(logTypes.ERROR, `インポートに失敗しました: ${error.message || error}`);
            }
            if (dom.importFile) {
                dom.importFile.value = "";
            }
        };
        reader.onerror = () => {
            logEvent(logTypes.ERROR, "ファイルの読み込みに失敗しました。");
            if (dom.importFile) {
                dom.importFile.value = "";
            }
        };
        reader.readAsText(file);
    }

    function sendText(body, label) {
        try {
            socket.send(body);
            const payload = label ? `${label}\n${body}`.trim() : body;
            logEvent(logTypes.OUT, payload);
            return true;
        } catch (error) {
            logEvent(logTypes.ERROR, `送信失敗: ${error}`);
            return false;
        }
    }

    function sendStoredMessage(message) {
        if (!requireOpenSocket()) {
            return;
        }

        const lines = getMessageLines(message);

        if (!lines.length) {
            logEvent(logTypes.ERROR, `${message.title} に送信できるメッセージがありません。`);
            return;
        }

        const total = lines.length;
        let successCount = 0;
        lines.forEach((line, index) => {
            const label = total > 1 && message.title
                ? `${message.title} (${index + 1}/${total})`
                : message.title;
            if (sendText(line, label)) {
                successCount += 1;
            }
        });

        if (total > 1) {
            logEvent(logTypes.INFO, `${message.title || "メッセージ"} を送信しました (${successCount}/${total})`);
        }
    }

    function deleteMessage(id) {
        messages = messages.filter((m) => m.id !== id);
        persistMessages();
        renderMessages();
    }

    function handleRegister(e) {
        e.preventDefault();
        const titleInput = dom.messageTitle.value;
        const bodyInput = dom.messageBody.value;
        const lines = parseLines(bodyInput);

        if (!lines.length) {
            logEvent(logTypes.ERROR, "登録するメッセージがありません。");
            return;
        }

        const message = {
            id: makeId(),
            title: buildTitle(titleInput, lines),
            lines,
            body: lines.join("\n")
        };

        messages = messages.concat([message]);
        persistMessages();
        renderMessages();
        dom.registerForm.reset();
        const info = lines.length > 1
            ? `${message.title} (${lines.length}件) を登録しました。`
            : `${message.title} を登録しました。`;
        logEvent(logTypes.INFO, info);
    }

    function buildTitle(titleInput, lines) {
        const input = titleInput.trim();
        if (input) {
            return input;
        }

        const first = lines[0] || "";
        if (!first) {
            return lines.length > 1 ? `メッセージ (${lines.length}件)` : "メッセージ";
        }

        const trimmed = first.length <= 20 ? first : `${first.slice(0, 20)}…`;
        if (lines.length === 1) {
            return trimmed;
        }
        return `${trimmed} 他${lines.length - 1}件`;
    }

    function handleConnect(e) {
        e.preventDefault();
        const url = dom.targetUrl.value.trim();
        if (!url) {
            logEvent(logTypes.ERROR, "送信先URLを入力してください。");
            return;
        }

        disconnect();
        try {
            socket = new WebSocket(url);
        } catch (error) {
            logEvent(logTypes.ERROR, `WebSocket作成に失敗しました: ${error}`);
            return;
        }

        localStorage.setItem(storageKeys.targetUrl, url);
        updateConnectionStatus("接続中...", "connecting");
        dom.connectButton.disabled = true;
        dom.disconnectButton.disabled = false;
        logEvent(logTypes.INFO, `接続を試行中: ${url}`);

        socket.addEventListener("open", () => {
            updateConnectionStatus("接続済み", "open");
            logEvent(logTypes.INFO, "WebSocket接続が確立しました。");
        });

        socket.addEventListener("message", (event) => {
            const payload = typeof event.data === "string" ? event.data : "(バイナリデータ)";
            logEvent(logTypes.IN, payload);
        });

        socket.addEventListener("error", (event) => {
            console.error("WebSocket error", event);
            logEvent(logTypes.ERROR, "WebSocketエラーが発生しました。");
        });

        socket.addEventListener("close", (event) => {
            const reason = event.reason || "接続が閉じられました。";
            logEvent(logTypes.INFO, reason);
            updateConnectionStatus("未接続", "closed");
            dom.connectButton.disabled = false;
            dom.disconnectButton.disabled = true;
            socket = null;
        });
    }

    function disconnect() {
        if (!socket) {
            updateConnectionStatus("未接続", "closed");
            dom.connectButton.disabled = false;
            dom.disconnectButton.disabled = true;
            return;
        }

        const readyState = socket.readyState;
        try {
            if (readyState === WebSocket.OPEN || readyState === WebSocket.CONNECTING) {
                socket.close(1000, "ユーザーによる切断");
            }
        } catch (error) {
            console.warn("Failed to close socket", error);
        }

        socket = null;
        updateConnectionStatus("未接続", "closed");
        dom.connectButton.disabled = false;
        dom.disconnectButton.disabled = true;
    }

    function handleManualSend() {
        const body = dom.manualMessage.value;
        if (!body.trim()) {
            logEvent(logTypes.ERROR, "送信するメッセージを入力してください。");
            return;
        }
        if (!requireOpenSocket()) {
            return;
        }
        sendText(body, "手動送信");
    }

    function clearLog() {
        dom.logList.innerHTML = "";
    }

    dom.connectionForm.addEventListener("submit", handleConnect);
    dom.disconnectButton.addEventListener("click", disconnect);
    dom.registerForm.addEventListener("submit", handleRegister);
    dom.clearRegisterForm.addEventListener("click", () => dom.registerForm.reset());
    dom.manualSend.addEventListener("click", handleManualSend);
    dom.clearLog.addEventListener("click", clearLog);
    if (dom.exportButton) {
        dom.exportButton.addEventListener("click", exportState);
    }
    if (dom.importButton) {
        dom.importButton.addEventListener("click", triggerImport);
    }
    if (dom.importFile) {
        dom.importFile.addEventListener("change", handleImportFile);
    }

    window.addEventListener("beforeunload", () => {
        if (socket) {
            socket.close();
        }
    });

    loadState();
})();
