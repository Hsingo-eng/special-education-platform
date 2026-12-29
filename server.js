const express = require("express");
const { GoogleGenerativeAI } = require("@google/generative-ai");
const cors = require("cors");
const dotenv = require("dotenv");
const { google } = require("googleapis");
const jwt = require("jsonwebtoken");
const crypto = require("crypto");
const http = require("http");
const { Server } = require("socket.io");
const multer = require("multer");
const stream = require("stream");
const { getMonitorApiResponse } = require("./monitoring");

// 載入環境變數
dotenv.config();
const MONITOR_USERNAME = process.env.MONITOR_USERNAME || "";
const MONITOR_PASSWORD = process.env.MONITOR_PASSWORD || "";
if (Boolean(MONITOR_USERNAME) !== Boolean(MONITOR_PASSWORD)) {
    throw new Error("MONITOR_USERNAME 和 MONITOR_PASSWORD 必須同時設定或同時留白。");
}
if (MONITOR_PASSWORD && MONITOR_PASSWORD.length < 20) {
    throw new Error("MONITOR_PASSWORD 至少需要 20 個字元。");
}
console.log("👉 程式讀到的 Sheet ID:", process.env.GOOGLE_SHEET_ID);

const app = express();
const PORT = process.env.PORT || 8080;

app.use(cors({
    origin: "*", 
    methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization"]
}));
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ limit: '10mb', extended: true }));

const server = http.createServer(app);
const io = new Server(server, {
    cors: {
        origin: "*", 
        methods: ["GET", "POST", "PUT"],
        allowedHeaders: ["Content-Type", "Authorization"],
        credentials: true
    },
    allowEIO3: true 
});

io.use((socket, next) => {
    const accessToken = socket.handshake.auth && socket.handshake.auth.token;
    if (!accessToken) return next(new Error("未登入"));

    jwt.verify(accessToken, process.env.JWT_SECRET, (error, user) => {
        if (error || !user || user.role === "monitor") return next(new Error("無權限"));
        socket.data.user = user;
        next();
    });
});

// --- 設定 ---
const SHEET_ID = process.env.GOOGLE_SHEET_ID;
const CALENDAR_ID = process.env.GOOGLE_CALENDAR_ID;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const DRIVE_FOLDER_ID = process.env.GOOGLE_DRIVE_FOLDER_ID || "1EzFYhf4zzYslzJL3rcccQlLJTR7_Sguq"; 

// --- OAuth2 驗證 ---
const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    "https://developers.google.com/oauthplayground"
);

oauth2Client.setCredentials({ refresh_token: process.env.GOOGLE_REFRESH_TOKEN });

const drive = google.drive({ version: "v3", auth: oauth2Client });
const sheets = google.sheets({ version: "v4", auth: oauth2Client });
const calendar = google.calendar({ version: "v3", auth: oauth2Client });

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 15 * 1024 * 1024 } });
const genAI = new GoogleGenerativeAI(GEMINI_API_KEY);

// --- 工具函式 ---
const getSheetData = async (sheetName) => {
    try {
        const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${sheetName}!A:Z` });
        const rows = res.data.values;
        if (!rows || rows.length === 0) return [];
        const headers = rows[0];
        return rows.slice(1).map(row => {
            let obj = {};
            headers.forEach((header, index) => obj[header] = row[index] || "");
            return obj;
        });
    } catch (error) {
        console.error(`❌ 讀取 ${sheetName} 失敗:`, error.message);
        return [];
    }
};

const appendRow = async (sheetName, dataObj) => {
    const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${sheetName}!1:1` });
    const headers = res.data.values[0];
    const row = headers.map(header => dataObj[header] || "");
    await sheets.spreadsheets.values.append({
        spreadsheetId: SHEET_ID, range: sheetName, valueInputOption: "USER_ENTERED", requestBody: { values: [row] }
    });
};

const updateRow = async (sheetName, id, updateData) => {
    const res = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${sheetName}!A:Z` });
    const rows = res.data.values;
    const headers = rows[0];
    let rowIndex = -1;
    for (let i = 1; i < rows.length; i++) {
        if (rows[i][0] === id) { rowIndex = i + 1; break; }
    }
    if (rowIndex === -1) throw new Error("找不到該筆 ID");
    let currentRowObj = {};
    headers.forEach((h, i) => currentRowObj[h] = rows[rowIndex - 1][i]);
    const finalData = { ...currentRowObj, ...updateData };
    const rowArray = headers.map(h => finalData[h] || "");
    await sheets.spreadsheets.values.update({
        spreadsheetId: SHEET_ID, range: `${sheetName}!A${rowIndex}`, valueInputOption: "USER_ENTERED", requestBody: { values: [rowArray] }
    });
};

// 刪除資料 (Google Sheet)
const deleteRow = async (sheetName, id) => {
    const res = await sheets.spreadsheets.get({ spreadsheetId: SHEET_ID });
    const sheet = res.data.sheets.find(s => s.properties.title === sheetName);
    const sheetId = sheet.properties.sheetId;

    const dataRes = await sheets.spreadsheets.values.get({ spreadsheetId: SHEET_ID, range: `${sheetName}!A:Z` });
    const rows = dataRes.data.values;
    let rowIndex = -1;
    for (let i = 1; i < rows.length; i++) {
        if (rows[i][0] === id) { rowIndex = i; break; }
    }
    if (rowIndex === -1) throw new Error("找不到該筆 ID");

    await sheets.spreadsheets.batchUpdate({
        spreadsheetId: SHEET_ID,
        requestBody: {
            requests: [{
                deleteDimension: { range: { sheetId: sheetId, dimension: "ROWS", startIndex: rowIndex, endIndex: rowIndex + 1 } }
            }]
        }
    });
};

const verifyToken = (req, res, next) => {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (!token) return res.status(401).json({ message: "未登入" });
    jwt.verify(token, process.env.JWT_SECRET, (err, user) => {
        if (err) return res.status(403).json({ message: "憑證無效" });
        req.user = user;
        next();
    });
};

const checkRole = (allowedRoles) => {
    return (req, res, next) => {
        if (allowedRoles.includes(req.user.role)) next();
        else res.status(403).json({ message: "您的權限不足" });
    };
};

const safeEqual = (value, expected) => {
    const valueBuffer = Buffer.from(String(value || ""));
    const expectedBuffer = Buffer.from(expected);
    return valueBuffer.length === expectedBuffer.length
        && crypto.timingSafeEqual(valueBuffer, expectedBuffer);
};

const getRoleLabel = (role) => role === 'teacher' ? '教師' : (role === 'therapist' ? '治療師' : '家長');

const cleanHomeAuthorName = (name, roleLabel) => String(name || '')
    .replace(/\s*[|｜]\s*/g, ' ')
    .replace(/\s*[|｜]\s*(教師|老師|治療師|家長)\s*$/, '')
    .replace(new RegExp(`\\s*[（(]\\s*${roleLabel === '教師' ? '(?:教師|老師)' : roleLabel}\\s*[)）]\\s*$`), '')
    .replace(new RegExp(`${roleLabel === '教師' ? '(?:教師|老師)' : roleLabel}$`), '')
    .trim();

const cleanQuestionPersonName = (name, role) => {
    const roleLabel = getRoleLabel(role);
    const rolePattern = roleLabel === '教師' ? '(?:教師|老師)' : roleLabel;
    return String(name || '')
        .replace(/\s*[|｜]\s*/g, ' ')
        .replace(new RegExp(`\\s*[（(]\\s*${rolePattern}\\s*[)）]`, 'g'), '')
        .replace(new RegExp(`\\s*${rolePattern}\\s*$`), '')
        .trim() || roleLabel;
};

const isRetryableGeminiError = (error) => {
    const status = error?.status ?? error?.response?.status;
    if (status !== undefined && [408, 429, 500, 502, 503, 504].includes(Number(status))) {
        return true;
    }

    const message = String(error?.message || '');
    const statusMatch = message.match(/\[(408|429|500|502|503|504)(?:\s+[^\]]*)?\]/);
    return Boolean(statusMatch)
        || error?.name === 'GoogleGenerativeAIAbortError'
        || /\b(ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|fetch failed|network error|timed? ?out|aborted)\b/i.test(message);
};

const generateSummaryWithFallback = async (prompt) => {
    const models = ['gemini-3.6-flash', 'gemini-3.5-flash-lite'];
    let lastError;

    for (const [modelIndex, modelName] of models.entries()) {
        try {
            const model = genAI.getGenerativeModel(
                { model: modelName, generationConfig: { maxOutputTokens: 128 } },
                { timeout: 10000 }
            );
            const result = await model.generateContent(prompt);
            return result.response.text();
        } catch (error) {
            lastError = error;
        }

        if (!isRetryableGeminiError(lastError)) throw lastError;
        if (modelIndex < models.length - 1) {
            console.warn(`⚠️ Gemini ${modelName} 暫時失敗，改用 ${models[modelIndex + 1]}`);
        }
    }

    throw lastError;
};

// --- API 路由 ---
app.use((req, res, next) => {
    if (!req.path.startsWith("/api/")) return next();

    const authHeader = req.headers.authorization || "";
    const accessToken = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (!accessToken) return next();

    let user;
    try {
        user = jwt.verify(accessToken, process.env.JWT_SECRET);
    } catch (error) {
        return next();
    }
    if (user.role !== "monitor") return next();

    if (req.method !== "GET") {
        return res.status(403).json({ message: "監控測試帳號為唯讀，無法修改資料。" });
    }
    if (req.path === "/api/auth/me") {
        return res.json({ username: user.username, role: user.role, name: user.name });
    }

    const result = getMonitorApiResponse(req.method, req.path);
    return res.status(result.status).json(result.body);
});

app.get("/", (req, res) => res.send("學前特教專業人員溝通平台後端伺服器運作中！🚀"));

app.post("/api/auth/login", async (req, res) => {
    const { username, password } = req.body;
    if (MONITOR_USERNAME && username === MONITOR_USERNAME) {
        if (!safeEqual(password, MONITOR_PASSWORD)) {
            return res.status(401).json({ message: "帳號或密碼錯誤" });
        }
        const monitorUser = { username: MONITOR_USERNAME, role: "monitor", name: "網站監控測試" };
        const token = jwt.sign(monitorUser, process.env.JWT_SECRET, { expiresIn: "1d" });
        return res.json({ token, user: { name: monitorUser.name, role: monitorUser.role } });
    }

    try {
        const users = await getSheetData("users");
        const user = users.find(u => u.username === username && u.password === password);
        if (!user) return res.status(401).json({ message: "帳號或密碼錯誤" });
        const token = jwt.sign({ username: user.username, role: user.role, name: user.name }, process.env.JWT_SECRET, { expiresIn: "7d" });
        res.json({ token, user: { name: user.name, role: user.role } });
    } catch (error) { res.status(500).json({ message: "伺服器內部錯誤" }); }
});

app.get("/api/auth/me", verifyToken, (req, res) => res.json(req.user));

// ==========================================
// 🧑‍🎓 個案資料 API
// ==========================================

// 讀取個案資料
app.get("/api/case_info", verifyToken, async (req, res) => {
    try {
        const data = await getSheetData("case_info");
        // 回傳第一筆(唯一一筆)資料，若無資料則回傳預設空值
        const caseData = data.length > 0 ? data[0] : { name: "尚未設定", grade: "-", birthday: "" };
        res.json({ data: caseData });
    } catch (e) {
        res.status(500).json({ message: e.message });
    }
});

// 更新個案資料 (限教師)
app.put("/api/case_info", verifyToken, checkRole(['teacher']), async (req, res) => {
    try {
        // 1. 從前端 req.body 中把能力面向的變數解構出來
        const { name, grade, birthday, understanding, expression, communication } = req.body;
        
        // 2. 依序對應試算表的 A 到 F 欄 (共 6 欄)
        await sheets.spreadsheets.values.update({
            spreadsheetId: SHEET_ID, 
            range: `case_info!A2:F2`, 
            valueInputOption: "USER_ENTERED",
            resource: { values: [[
                name || "", 
                grade || "", 
                birthday || "", 
                understanding || "", 
                expression || "", 
                communication || ""
            ]] }
        });
        
        if (typeof io !== 'undefined') io.emit("case_info_update");
        res.json({ message: "個案資料更新成功" });
    } catch (e) {
        res.status(500).json({ message: e.message });
    }
});

// --- 📅 行事曆 API ---
app.get("/api/calendar", verifyToken, async (req, res) => {
    try {
        const startOfMonth = new Date(); startOfMonth.setDate(1); startOfMonth.setHours(0, 0, 0, 0);
        const response = await calendar.events.list({
            calendarId: CALENDAR_ID, timeMin: startOfMonth.toISOString(), maxResults: 50, singleEvents: true, orderBy: 'startTime',
        });
        
        // ✨ 新增 .filter(...) 條件，只要標題包含「生日」就直接過濾掉，不送到前端
        const events = response.data.items
            .filter(event => event.summary && !event.summary.includes("生日")) 
            .map(event => ({
                id: event.id, 
                title: event.summary, 
                start: event.start.dateTime || event.start.date, 
                end: event.end.dateTime || event.end.date,
                description: event.description, 
                role: event.description && event.description.includes("老師") ? 'teacher' : 'therapist'
            }));
            
        res.json({ data: events });
    } catch (error) { 
        res.status(500).json({ message: "無法讀取行事曆" }); 
    }
});

app.post("/api/calendar", verifyToken, checkRole(['teacher', 'therapist']), async (req, res) => {
    try {
        const { title, start, end, description } = req.body;
        const event = {
            summary: title, description: `${description || ""} (由 ${req.user.name} 新增)`,
            start: { dateTime: new Date(start).toISOString(), timeZone: 'Asia/Taipei' },
            end: { dateTime: end ? new Date(end).toISOString() : new Date(new Date(start).getTime() + 60*60*1000).toISOString(), timeZone: 'Asia/Taipei' },
        };
        const response = await calendar.events.insert({ calendarId: CALENDAR_ID, resource: event });
        io.emit('calendar_update', { action: 'add', username: req.user.username, user: req.user.name });
        res.json({ message: "新增成功", data: response.data });
    } catch (error) { res.status(500).json({ message: "新增失敗" }); }
});

app.put("/api/calendar/:id", verifyToken, checkRole(['teacher', 'therapist']), async (req, res) => {
    try {
        const { id } = req.params; const { title, start, end, description } = req.body;
        const event = {
            summary: title, description: `${description || ""} (由 ${req.user.name} 編輯)`,
            start: { dateTime: new Date(start).toISOString(), timeZone: 'Asia/Taipei' },
            end: { dateTime: end ? new Date(end).toISOString() : new Date(new Date(start).getTime() + 60*60*1000).toISOString(), timeZone: 'Asia/Taipei' },
        };
        const response = await calendar.events.update({ calendarId: CALENDAR_ID, eventId: id, resource: event });
        io.emit('calendar_update', { action: 'update', username: req.user.username, user: req.user.name });
        res.json({ message: "更新成功", data: response.data });
    } catch (error) { res.status(500).json({ message: "更新失敗" }); }
});

app.delete("/api/calendar/:id", verifyToken, checkRole(['teacher', 'therapist']), async (req, res) => {
    try {
        const { id } = req.params;
        await calendar.events.delete({ calendarId: CALENDAR_ID, eventId: id });
        io.emit('calendar_update', { action: 'delete', username: req.user.username, user: req.user.name });
        res.json({ message: "刪除成功" });
    } catch (error) { 
        // ✨ 加入 console.error，將 Google 的真實報錯印在 Railway 的 Logs 裡面
        console.error("Google Calendar 刪除失敗:", error.message || error);
        res.status(500).json({ message: "刪除失敗" }); 
    }
});
// --- 治療紀錄 API ---
app.get("/api/records", verifyToken, async (req, res) => {
    if (req.user.role === 'parents') return res.status(403).json({ message: "家長權限無法查看" });
    const data = await getSheetData("records"); res.json({ data });
});

app.post("/api/records", verifyToken, checkRole(['therapist']), async (req, res) => {
    try {
        const {
            date, session_Type, duration,
            comp_content, comp_perf, exp_content, exp_perf,
            art_content, art_perf, comm_content, comm_perf,
            participation, participation_oth, 
            strategies, strategies_other, remarks,
            assessment, goals_status, class_integration, replies
        } = req.body;

        // ⚠️ 這裡的順序必須嚴格對應試算表的 A 到 U 欄 (共 21 欄)
        const newRecord = {
            id: `rec-${Date.now()}`,                      // A: id
            date: date || new Date().toISOString().split('T')[0], // B: date
            session_Type: session_Type || "",             // C: session_Type
            duration: duration || "",                     // D: duration
            comp_content: comp_content || "",             // E: comp_content
            comp_perf: comp_perf || "",                   // F: comp_perf
            exp_content: exp_content || "",               // G: exp_content
            exp_perf: exp_perf || "",                     // H: exp_perf
            art_content: art_content || "",               // I: art_content
            art_perf: art_perf || "",                     // J: art_perf
            comm_content: comm_content || "",             // K: comm_content
            comm_perf: comm_perf || "",                   // L: comm_perf
            participation: participation || "",           // M: participation
            participation_oth: participation_oth || "",   // N: participation_oth
            strategies: strategies || "",                 // O: strategies
            strategies_other: strategies_other || "",     // P: strategies_other
            remarks: remarks || "",                       // Q: remarks
            assessment: assessment || "",                 // R: assessment
            goals_status: goals_status || "",             // S: goals_status
            class_integration: class_integration || "",   // T: class_integration
            replies: replies || "[]"                      // U: replies (預設寫入空陣列，防止前端解析崩潰)
        };

        await appendRow("records", newRecord);
        io.emit("record_update", { action: 'add', username: req.user.username, user: req.user.name });
        res.json({ message: "新增成功", data: newRecord });
    } catch (e) { 
        res.status(500).json({ message: e.message }); 
    }
});

// 治療紀錄留言回覆
app.post("/api/records/reply", verifyToken, async (req, res) => {
    try {
        const { recordId, replyText } = req.body;
        const allRecords = await getSheetData("records");
        const rIndex = allRecords.findIndex(r => r.id === recordId);
        
        if (rIndex === -1) return res.status(404).json({ message: "找不到該紀錄" });

        const replies = allRecords[rIndex].replies ? JSON.parse(allRecords[rIndex].replies) : [];
        let roleLabel = req.user.role === 'teacher' ? '教師' : (req.user.role === 'therapist' ? '治療師' : '家長');
        
        replies.push({
            id: `rr-${Date.now()}`,
            author: `${req.user.name} | ${roleLabel}`,
            text: replyText,
            timestamp: new Date().toISOString()
        });

        // 假設 replies 建立在 Google Sheet records 表格的第 R 欄 (依您實際欄位順序調整，若 R 欄是第 18 欄，則填寫 R)
        // 建議您確認您的 replies 標題是在第幾欄，這裡假設為 R 欄：
        await sheets.spreadsheets.values.update({
            spreadsheetId: SHEET_ID, 
            range: `records!U${rIndex + 2}`, // ⚠️ 請確認 R 欄是否為您的 replies 欄位
            valueInputOption: "USER_ENTERED",
            resource: { values: [[JSON.stringify(replies)]] }
        });

        if (typeof io !== 'undefined') io.emit("record_update");
        res.json({ message: "回覆成功" });
    } catch (e) { 
        console.error("紀錄回覆失敗:", e);
        res.status(500).json({ message: e.message }); 
    }
});

// 編輯治療紀錄
app.put("/api/records/:id", verifyToken, checkRole(['therapist', 'teacher']), async (req, res) => {
    try {
        const id = req.params.id;
        const updateData = req.body;
        // 為了安全，確保編輯時不會不小心洗掉原有的留言紀錄
        delete updateData.replies; 
        
        await updateRow("records", id, updateData);
        if (typeof io !== 'undefined') io.emit("record_update");
        res.json({ message: "更新成功" });
    } catch (e) { 
        res.status(500).json({ message: e.message }); 
    }
});

// 刪除治療紀錄
app.delete("/api/records/:id", verifyToken, checkRole(['therapist', 'teacher']), async (req, res) => {
    try {
        await deleteRow("records", req.params.id);
        if (typeof io !== 'undefined') io.emit("record_update");
        res.json({ message: "刪除成功" });
    } catch (e) { 
        res.status(500).json({ message: e.message }); 
    }
});

// ==========================================
// --- 留言板 API (讀取與新增) ---
// ==========================================
app.get("/api/messages", verifyToken, async (req, res) => {
    const data = await getSheetData("messages"); 
    res.json({ data });
});

app.post("/api/messages", verifyToken, async (req, res) => {
    try {
        const newMsg = {
            id: `msg-${Date.now()}`, user_name: req.user.name, username: req.user.username,
            role: req.user.role, message: req.body.message, timestamp: new Date().toISOString()
        };
        await appendRow("messages", newMsg);
        io.emit("message_update", newMsg);
        res.json({ message: "留言成功" });
    } catch (e) { res.status(500).json({ message: e.message }); }
});

// ==========================================
// 🟢 留言板 AI 重點摘要 API（精簡官方 SDK 版）
// ==========================================
app.get('/api/summary', verifyToken, async (req, res) => {
    try {
        const apiKey = process.env.GEMINI_API_KEY?.trim();
        if (!apiKey) {
            console.error("❌ 找不到 GEMINI_API_KEY");
            return res.status(500).json({ error: "伺服器未設定 GEMINI_API_KEY" });
        }

        const allMessages = await getSheetData("messages");
        if (!allMessages || allMessages.length === 0) {
            return res.json({ summary: "目前留言板尚無內容可以統整喔！" });
        }

        const messageText = allMessages
            .filter(m => (m.message || '').trim())
            .map(m => {
                const roleName = m.role === 'teacher' ? '教師' : (m.role === 'therapist' ? '治療師' : '家長');
                return `${roleName} (${m.user_name || m.username || '匿名'}): ${m.message}`;
            })
            .join('\n');

        if (!messageText) {
            return res.json({ summary: "目前留言板內容為空，無法生成摘要。" });
        }

        const prompt = `你是一個專業的特殊教育個案管理 AI 助手。請閱讀以下跨專業團隊與家長的留言紀錄，並用繁體中文以「條列式」寫出一份簡短、精準的「重點摘要」，幫助團隊快速掌握溝通重點，字數請盡量控制在 100 字以內。\n\n近期留言紀錄：\n${messageText}`;

        const responseText = await generateSummaryWithFallback(prompt);

        res.json({ summary: responseText });
        console.log("✅ AI 摘要成功生成！");

    } catch (error) {
        console.error("❌ AI 摘要生成失敗:", error);
        if (isRetryableGeminiError(error)) {
            return res.status(503).json({ error: "AI 摘要服務目前忙碌，請稍後再試。" });
        }
        res.status(500).json({ error: "AI 摘要生成失敗，請稍後再試。" });
    }
});

// ==========================================
// 🏠 居家表現 API (貼文與雙向回覆)
// ==========================================
// 1. 取得所有居家表現紀錄 (加入好棒、驚喜解析)
app.get("/api/home_logs", verifyToken, async (req, res) => {
    try {
        const data = await getSheetData("home_logs");
        const parsedData = data.map(log => ({
            ...log,
            replies: log.replies ? JSON.parse(log.replies) : [],
            tags: log.tags ? JSON.parse(log.tags) : [],
            reactions: log.reactions ? JSON.parse(log.reactions) : { encourage: [], read: [], love: [], great: [], surprise: [] }
        })).reverse();
        res.json({ data: parsedData });
    } catch (e) {
        res.status(500).json({ message: "讀取失敗: " + e.message });
    }
});

// 2. 新增居家表現貼文 (加入好棒、驚喜初始化)
app.post("/api/home_logs", verifyToken, checkRole(['parents']), async (req, res) => {
    try {
        const roleLabel = getRoleLabel(req.user.role);
        const newLog = {
            id: `log-${Date.now()}`,
            datetime: new Date().toISOString(),
            author: `${cleanHomeAuthorName(req.user.name, roleLabel) || req.user.username} | ${roleLabel}`,
            content: req.body.content || "",
            image: req.body.image || "",
            replies: JSON.stringify([]),
            tags: JSON.stringify(req.body.tags || []),
            reactions: JSON.stringify({ encourage: [], read: [], love: [], great: [], surprise: [] })
        };
        await appendRow("home_logs", newLog);
        io.emit("home_log_update", { action: 'add', username: req.user.username, user: req.user.name });
        res.json({ message: "發佈成功" });
    } catch (e) { 
        res.status(500).json({ message: e.message }); 
    }
});

// 🌟 修改：微互動更新 API (愛心、鼓勵、已閱、好棒、驚喜)
app.put("/api/home_logs/:id/reaction", verifyToken, async (req, res) => {
    try {
        const { id } = req.params;
        const { type } = req.body; 
        const logs = await getSheetData("home_logs");
        const logIndex = logs.findIndex(l => l.id === id);
        
        if (logIndex === -1) return res.status(404).json({ message: "找不到該貼文" });

        let reactions = logs[logIndex].reactions ? JSON.parse(logs[logIndex].reactions) : { encourage: [], read: [], love: [], great: [], surprise: [] };
        
        // 確保結構存在
        if (!reactions[type]) reactions[type] = [];

        // 切換邏輯：如果已經點過就取消，沒點過就加入
        const userKey = req.user.username; 
        const idx = reactions[type].indexOf(userKey);
        if (idx > -1) {
            reactions[type].splice(idx, 1);
        } else {
            reactions[type].push(userKey);
        }

        const updatedReactionsStr = JSON.stringify(reactions);

        // 更新至 Google Sheet
        await updateRow("home_logs", id, { reactions: updatedReactionsStr });

        // 🟢 關鍵修正：將廣播事件改名為 'reaction_update'，這樣前端就不會誤以為有新文章而重整頁面
        if (typeof io !== 'undefined') io.emit("reaction_update", { logId: id });
        res.json({ message: "互動更新成功" });
    } catch (e) { 
        res.status(500).json({ message: e.message }); 
    }
});

// 3. 新增回覆 (教師與治療師端)
app.post("/api/home_logs/reply", verifyToken, checkRole(['teacher', 'therapist']), async (req, res) => {
    try {
        const { logId, replyText } = req.body;
        const allLogs = await getSheetData("home_logs");
        const logIndex = allLogs.findIndex(log => log.id === logId);
        
        if (logIndex === -1) return res.status(404).json({ message: "找不到該貼文" });

        // 解析舊有回覆
        const replies = allLogs[logIndex].replies ? JSON.parse(allLogs[logIndex].replies) : [];
        
        // 標示回覆者的專業身分
        let roleLabel = req.user.role === 'teacher' ? '教師' : (req.user.role === 'therapist' ? '治療師' : '家長');
        replies.push({
            id: `rep-${Date.now()}`,
            author: `${req.user.name} | ${roleLabel}`,
            text: replyText,
            timestamp: new Date().toISOString()
        });

        const updatedRepliesString = JSON.stringify(replies);

        // 使用 Google Sheets API 覆寫特定儲存格。
        await sheets.spreadsheets.values.update({
            spreadsheetId: SHEET_ID,
            range: `home_logs!F${logIndex + 2}`, // F欄為replies，logIndex + 2為對應的列數
            valueInputOption: "USER_ENTERED",
            resource: {
                values: [[updatedRepliesString]]
            }
        });

        // 廣播通知前端更新畫面
        if (typeof io !== 'undefined') {
            io.emit("home_log_update", {
                action: 'reply',
                username: req.user.username,
                user: req.user.name,
                message: `${req.user.name} 回覆了居家表現貼文`
            });
        }

        res.json({ message: "回覆成功" });
    } catch (e) { 
        console.error("居家表現回覆失敗:", e); // 將錯誤印在 Railway 後台方便追蹤
        res.status(500).json({ message: e.message }); 
    }
});

// 4. 刪除居家表現貼文
app.delete("/api/home_logs/:id", verifyToken, async (req, res) => {
    try {
        await deleteRow("home_logs", req.params.id);
        if (typeof io !== 'undefined') io.emit("home_log_update", { action: 'delete', username: req.user.username, user: req.user.name });
        res.json({ message: "刪除成功" });
    } catch (e) {
        res.status(500).json({ message: e.message });
    }
});

// 5. 刪除居家表現回覆 (收回留言)
app.put("/api/home_logs/:id", verifyToken, async (req, res) => {
    try {
        const { id } = req.params;
        const { replies } = req.body;
        
        // 透過 updateRow 更新特定的 replies 欄位
        await updateRow("home_logs", id, { replies: replies });
        
        if (typeof io !== 'undefined') io.emit("home_log_update", { action: 'reply_delete', username: req.user.username, user: req.user.name });
        res.json({ message: "回覆刪除成功" });
    } catch (e) {
        res.status(500).json({ message: e.message });
    }
});

// --- IEP API ---
app.get("/api/iep", verifyToken, async (req, res) => {
    const data = await getSheetData("iep_files"); res.json({ data });
});
app.post("/api/iep", verifyToken, checkRole(['teacher']), upload.single('file'), async (req, res) => {
    try {
        const file = req.file;
        if (!file) return res.status(400).json({ message: "未選擇檔案" });

        let finalFileName = file.originalname;
        try { finalFileName = Buffer.from(file.originalname, 'latin1').toString('utf8'); } catch (e) {}

        // 🟢 終極穩定上傳串流
        const bufferStream = stream.Readable.from(file.buffer);

        const driveRes = await drive.files.create({
            requestBody: { name: finalFileName, parents: [DRIVE_FOLDER_ID] },
            media: { mimeType: file.mimetype, body: bufferStream },
            fields: 'id, name, webViewLink',
        });

        const { id, name, webViewLink } = driveRes.data;
        const newRecord = {
            id: `iep-${Date.now()}`, filename: name, drive_file_id: id, uploaded_by: req.user.name,
            uploader: req.user.name, role: req.user.role, file_link: webViewLink, url: webViewLink,
            upload_date: new Date().toISOString().split('T')[0], comments: req.body.comments || ""
        };

        await appendRow("iep_files", newRecord);
        io.emit("iep_update", {
            action: 'add',
            username: req.user.username,
            user: req.user.name,
            filename: newRecord.filename
        });
        res.json({ message: "上傳成功", data: newRecord });
    } catch (error) {
        console.error("上傳失敗:", error);
        res.status(500).json({ message: "上傳失敗: " + error.message });
    }
});

app.delete("/api/iep/:id", verifyToken, checkRole(['teacher']), async (req, res) => {
    try {
        const { id } = req.params;
        const data = await getSheetData("iep_files");
        const record = data.find(r => r.id === id);
        
        // 1. 先把 Google Drive 雲端硬碟上的檔案刪除
        if (record && record.drive_file_id) {
            try { await drive.files.delete({ fileId: record.drive_file_id }); } 
            catch (e) { console.warn("Google Drive 檔案已不存在，直接刪除紀錄"); }
        }
        
        // 2. 把 Google Sheet 裡的紀錄刪除
        await deleteRow("iep_files", id);
        io.emit("iep_update", { action: 'delete', id, username: req.user.username, user: req.user.name });
        res.json({ message: "刪除成功" });
    } catch (error) {
        console.error("刪除失敗:", error);
        res.status(500).json({ message: "刪除失敗" });
    }
});
// ==========================================
// 🎯 IEP 執行目標與策略 API
// ==========================================

// 1. 取得所有 IEP 目標與策略
app.get("/api/iep_goals", verifyToken, async (req, res) => {
    try {
        const data = await getSheetData("iep_goals");
        const parsedData = data.map(g => ({
            ...g,
            strategies: g.strategies ? JSON.parse(g.strategies) : []
        })).reverse(); // 最新目標排前面
        res.json({ data: parsedData });
    } catch (e) {
        res.status(500).json({ message: "讀取失敗: " + e.message });
    }
});

// 2. 新增 IEP 目標 (限教師)
app.post("/api/iep_goals", verifyToken, checkRole(['teacher']), async (req, res) => {
    try {
        const newGoal = {
            id: `ig-${Date.now()}`,
            date: new Date().toISOString().split('T')[0],
            goal_title: req.body.title,
            creator: req.user.name,
            strategies: JSON.stringify([]), // 初始化空陣列
            status: "未開始"
        };
        await appendRow("iep_goals", newGoal);
        if (typeof io !== 'undefined') io.emit("iep_update"); // 觸發畫面更新
        res.json({ message: "新增目標成功" });
    } catch (e) { 
        res.status(500).json({ message: e.message }); 
    }
});
// 6. 更新 IEP 目標狀態 (個管師專屬權限)
app.put("/api/iep_goals/:id/status", verifyToken, checkRole(['teacher']), async (req, res) => {
    try {
        await updateRow("iep_goals", req.params.id, { status: req.body.status });
        if (typeof io !== 'undefined') io.emit("iep_update");
        res.json({ message: "狀態更新成功" });
    } catch (e) {
        res.status(500).json({ message: e.message });
    }
});

// 3. 治療師/教師 針對目標新增「具體作法與策略」
app.post("/api/iep_goals/strategy", verifyToken, async (req, res) => {
    try {
        const { goalId, strategyText } = req.body;
        const allGoals = await getSheetData("iep_goals");
        const gIndex = allGoals.findIndex(g => g.id === goalId);
        
        if (gIndex === -1) return res.status(404).json({ message: "找不到該目標" });

        const strategies = allGoals[gIndex].strategies ? JSON.parse(allGoals[gIndex].strategies) : [];
        let roleLabel = req.user.role === 'teacher' ? '教師' : (req.user.role === 'therapist' ? '治療師' : '家長');
        
        strategies.push({
            id: `st-${Date.now()}`,
            author: `${req.user.name} | ${roleLabel}`,
            text: strategyText,
            timestamp: new Date().toISOString()
        });

        const updatedStrategiesString = JSON.stringify(strategies);

        // 更新至 Google Sheet 的 E 欄 (strategies 欄位)
        await sheets.spreadsheets.values.update({
            spreadsheetId: SHEET_ID, 
            range: `iep_goals!E${gIndex + 2}`, 
            valueInputOption: "USER_ENTERED",
            resource: { values: [[updatedStrategiesString]] }
        });

        if (typeof io !== 'undefined') io.emit("iep_update");
        res.json({ message: "新增作法成功" });
    } catch (e) { 
        console.error("新增策略失敗:", e);
        res.status(500).json({ message: e.message }); 
    }
});
// 4. 刪除 IEP 大目標 (限教師)
app.delete("/api/iep_goals/:id", verifyToken, checkRole(['teacher']), async (req, res) => {
    try {
        await deleteRow("iep_goals", req.params.id);
        if (typeof io !== 'undefined') io.emit("iep_update");
        res.json({ message: "刪除目標成功" });
    } catch (e) {
        res.status(500).json({ message: e.message });
    }
});

// 5. 刪除 IEP 具體作法 (教師可刪全部，其他人只能刪除自己的)
app.delete("/api/iep_goals/:goalId/strategy/:strategyId", verifyToken, async (req, res) => {
    try {
        const { goalId, strategyId } = req.params;
        const allGoals = await getSheetData("iep_goals");
        const gIndex = allGoals.findIndex(g => g.id === goalId);
        
        if (gIndex === -1) return res.status(404).json({ message: "找不到該目標" });

        let strategies = allGoals[gIndex].strategies ? JSON.parse(allGoals[gIndex].strategies) : [];
        
        // 過濾掉要刪除的策略 (保留不相等的)
        strategies = strategies.filter(s => s.id !== strategyId);

        // 更新回 Google Sheet
        await sheets.spreadsheets.values.update({
            spreadsheetId: SHEET_ID, 
            range: `iep_goals!E${gIndex + 2}`, 
            valueInputOption: "USER_ENTERED",
            resource: { values: [[JSON.stringify(strategies)]] }
        });

        if (typeof io !== 'undefined') io.emit("iep_update");
        res.json({ message: "刪除作法成功" });
    } catch (e) { 
        res.status(500).json({ message: e.message }); 
    }
});

// --- 提問回覆 API ---
app.get("/api/questions", verifyToken, async (req, res) => {
    const data = await getSheetData("questions"); res.json({ data });
});

app.post("/api/questions", verifyToken, async (req, res) => {
    try {
        const newQuestion = {
            id: `q-${Date.now()}`, date: new Date().toISOString().split('T')[0], asker_name: cleanQuestionPersonName(req.user.name, req.user.role),
            asker_username: req.user.username, asker_role: req.user.role, target_role: req.body.target_role, question: req.body.question,
            replier_name: "", reply: "", status: "待回覆"
        };
        await appendRow("questions", newQuestion);
        io.emit("question_update", {
            action: 'ask',
            username: req.user.username,
            asker_username: req.user.username,
            asker_name: req.user.name,
            asker_role: req.user.role,
            target_role: req.body.target_role,
            question: req.body.question
        });
        res.json({ message: "提問成功", data: newQuestion });
    } catch (e) { res.status(500).json({ message: e.message }); }
});

// 刪除提問 (將整筆問題與底下的回覆一併刪除)
app.delete("/api/questions/:id", verifyToken, async (req, res) => {
    try {
        await deleteRow("questions", req.params.id);
        io.emit("question_update", { action: "delete", id: req.params.id });
        res.json({ message: "刪除提問成功" });
    } catch (e) {
        res.status(500).json({ message: e.message });
    }
});

// 更新提問回覆 (加入防呆：若回覆被刪光，狀態自動退回「待回覆」)
app.put("/api/questions/:id", verifyToken, async (req, res) => {
    try {
        const { id } = req.params; const { reply } = req.body;
        const questions = await getSheetData("questions");
        const question = questions.find(item => item.id === id);
        if (!question) return res.status(404).json({ message: "找不到該筆提問" });
        
        // 動態判斷狀態
        const newStatus = reply && reply.trim() !== "" ? "已回覆" : "待回覆";
        
        await updateRow("questions", id, { 
            reply: reply, 
            replier_name: cleanQuestionPersonName(req.user.name, req.user.role), 
            status: newStatus 
        });
        io.emit("question_update", { action: 'reply' });
        res.json({ message: "回覆更新成功" });
    } catch (e) { res.status(500).json({ message: e.message }); }
});

// ==========================================
// 💡 系統 Q&A 回報 API
// ==========================================

// 1. 寫入提問 (POST)
app.post("/api/system_qa", verifyToken, async (req, res) => {
    try {
        const roleLabel = getRoleLabel(req.user.role);
        const newQA = {
            id: `qa-${Date.now()}`,
            datetime: new Date().toISOString(),
            author: `${req.user.name || req.user.username} | ${roleLabel}`,
            content: req.body.content || "",
            reply: "" // 🌟 補上這個空的回覆欄位，確保對齊 Google Sheets 的 5 個欄位
        };
        
        await appendRow("system_qa", newQA);
        
        res.json({ message: "回報成功" });
    } catch (e) {
        res.status(500).json({ message: e.message });
    }
});

// 2. 🌟 新增讀取 API (GET)：讓畫面可以顯示歷史問題與管理員回覆
app.get("/api/system_qa", verifyToken, async (req, res) => {
    try {
        const data = await getSheetData("system_qa");
        // 若沒有資料則回傳空陣列防呆
        res.json({ data: data || [] }); 
    } catch (e) {
        res.status(500).json({ message: e.message });
    }
});

// 🟢 終極防呆版：直接在裡面寫死 process.env.PORT，不用管變數叫什麼了！
server.listen(process.env.PORT || 8080, "0.0.0.0", () => {
    console.log("伺服器成功啟動，正在監聽 Render 指定的 Port！");
});
