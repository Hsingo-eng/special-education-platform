const createMonitorData = () => {
    const now = new Date();
    const today = now.toISOString().slice(0, 10);
    const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const eventStart = new Date(now.getTime() + 60 * 60 * 1000).toISOString();
    const eventEnd = new Date(now.getTime() + 2 * 60 * 60 * 1000).toISOString();

    return {
        "/api/case_info": {
            data: {
                name: "監控測試個案小安",
                grade: "大班",
                birthday: "2020-05-15",
                understanding: "能理解簡單的兩步驟指令。",
                expression: "會使用短句表達需求。",
                communication: "在熟悉情境中能主動回應。"
            }
        },
        "/api/calendar": {
            data: [{
                id: "monitor-event-1",
                title: "測試行程：跨專業討論",
                start: eventStart,
                end: eventEnd,
                role: "teacher"
            }, {
                id: "monitor-event-2",
                title: "測試行程：居家練習回顧",
                start: `${tomorrow}T09:00:00+08:00`,
                end: `${tomorrow}T09:30:00+08:00`,
                role: "therapist"
            }]
        },
        "/api/records": {
            data: [{
                id: "monitor-record-1",
                date: today,
                session_Type: "語言治療（測試）",
                duration: "30 分鐘",
                comp_content: "理解生活情境中的常用詞彙",
                comp_perf: "在圖片提示下能正確配對",
                exp_content: "練習以短句描述圖片",
                exp_perf: "能說出包含主詞與動作的句子",
                art_content: "口語輪替練習",
                art_perf: "能等待並輪流回應",
                comm_content: "主動表達需求",
                comm_perf: "在兩次提示內完成表達",
                participation: "投入",
                participation_oth: "",
                strategies: "提供圖片提示與等待時間",
                strategies_other: "",
                remarks: "以上皆為虛構的監控測試內容。",
                assessment: "",
                goals_status: "練習中",
                class_integration: "於晨間分享時練習描述圖片",
                replies: "[]"
            }]
        },
        "/api/messages": {
            data: [{
                id: "monitor-message-1",
                username: "monitor-demo-family",
                user_name: "測試家長",
                role: "parents",
                message: "測試留言：今天在家練習了描述圖片。",
                timestamp: now.toISOString()
            }, {
                id: "monitor-message-2",
                username: "monitor-demo-therapist",
                user_name: "測試治療師",
                role: "therapist",
                message: "測試回覆：可以先提供兩張圖片，讓孩子選擇想分享的內容。",
                timestamp: new Date(now.getTime() - 30 * 60 * 1000).toISOString()
            }]
        },
        "/api/summary": {
            summary: "• 測試家長分享了居家圖片描述練習。\n• 測試治療師建議以二選一圖片提示協助表達。"
        },
        "/api/home_logs": {
            data: [{
                id: "monitor-home-log-1",
                datetime: now.toISOString(),
                author: "測試家長 | 家長",
                content: "測試資料：小安今天選了一張喜歡的動物圖片，並用短句說出圖片中的內容。",
                image: "",
                replies: [{
                    id: "monitor-home-reply-1",
                    author: "測試治療師 | 治療師",
                    text: "測試回覆：很棒的練習，可以延伸詢問圖片中的角色正在做什麼。",
                    timestamp: now.toISOString()
                }],
                tags: ["語言表達", "測試資料"],
                reactions: {
                    encourage: ["monitor-demo-therapist"],
                    read: ["monitor-demo-teacher"],
                    love: [],
                    great: ["monitor-demo-family"],
                    surprise: []
                }
            }]
        },
        "/api/iep": {
            data: [{
                id: "monitor-iep-file-1",
                filename: "監控測試用文件（虛構資料）.pdf",
                uploaded_by: "測試教師 | 教師",
                uploader: "測試教師",
                role: "teacher",
                upload_date: today,
                file_link: "#"
            }]
        },
        "/api/iep_goals": {
            data: [{
                id: "monitor-goal-1",
                date: today,
                goal_title: "以短句描述熟悉的圖片內容（測試目標）",
                creator: "測試教師",
                status: "練習中",
                strategies: [{
                    id: "monitor-strategy-1",
                    author: "測試治療師 | 治療師",
                    text: "提供圖片選擇，並留出等待時間讓孩子組織語句。",
                    timestamp: now.toISOString()
                }]
            }]
        },
        "/api/questions": {
            data: [{
                id: "monitor-question-1",
                date: today,
                asker_name: "測試家長",
                asker_username: "monitor-demo-family",
                asker_role: "parents",
                target_role: "therapist",
                question: "測試提問：在家練習描述圖片時，可以怎麼給提示？",
                replier_name: "測試治療師",
                reply: "測試回覆：先提供兩個選項，再逐步增加描述細節。",
                status: "已回覆"
            }]
        },
        "/api/system_qa": {
            data: [{
                id: "monitor-qa-1",
                datetime: now.toISOString(),
                author: "監控測試帳號 | 監控",
                content: "這是合成的系統操作問題範例。",
                reply: "這是合成的管理員回覆範例。"
            }]
        }
    };
};

const getMonitorApiResponse = (method, path) => {
    if (method !== "GET") {
        return { status: 403, body: { message: "監控測試帳號為唯讀，無法修改資料。" } };
    }

    const data = createMonitorData();
    if (!Object.prototype.hasOwnProperty.call(data, path)) {
        return { status: 404, body: { message: "此 API 不在監控測試資料範圍內。" } };
    }

    return { status: 200, body: data[path] };
};

module.exports = { getMonitorApiResponse };
