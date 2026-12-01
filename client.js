const API_URL = "https://special-education-platform-production.up.railway.app";
let currentUser = null;
let token = localStorage.getItem("token");
let socket = null;
let calendar = null;

const APP_SECTIONS = [
    'login-section',
    'dashboard-section',
    'content-area',
    'section-records',
    'section-iep',
    'section-messages',
    'section-questions',
    'section-calendar',
    'section-home-log',
    'section-guide' // 🌟 加上這一行
];

const safeCall = (fn) => typeof fn === 'function' && fn();
const hasElement = (id) => !!document.getElementById(id);

const getUserRoleLabel = (role) => {
    if (role === 'teacher') return '教師';
    if (role === 'therapist') return '治療師';
    return '家長';
};

const normalizeRoleLabel = (label = '') => {
    if (!label) return '家長';
    const clean = String(label)
        .replace(/老師\s*\(教師\)|教師\s*\(老師\)|治療師\s*\(治療師\)|家長\s*\(家長\)/g, match => {
            if (match.includes('老師') || match.includes('教師')) return '教師';
            if (match.includes('治療師')) return '治療師';
            return '家長';
        })
        .replace(/\s*\((教師|治療師|家長|老師)\)\s*/g, '')
        .replace(/老師/g, '教師');

    const normalized = clean.toLowerCase();
    if (normalized === 'teacher') return '教師';
    if (normalized === 'therapist') return '治療師';
    if (normalized === 'parent' || normalized === 'parents') return '家長';
    return clean || '家長';
};

const formatHomeAuthor = (author = '') => {
    const rawAuthor = String(author).trim();
    const parts = rawAuthor.split(/[|｜]/).map(part => part.trim()).filter(Boolean);
    const roleText = parts.length > 1 ? parts.pop() : rawAuthor;
    const role = normalizeRoleLabel(roleText);
    let name = parts.join(' ');
    const roleSuffix = role === '教師' ? '(?:教師|老師)' : role;
    name = name
        .replace(new RegExp(`\\s*[（(]\\s*${roleSuffix}\\s*[)）]\\s*$`), '')
        .replace(new RegExp(`${roleSuffix}$`), '')
        .trim();

    const roleOnlyNames = {
        teacher: '教師',
        therapist: '治療師',
        parents: '家長',
        parent: '家長',
        教師: '教師',
        老師: '教師',
        治療師: '治療師',
        家長: '家長'
    };
    if (roleOnlyNames[name] || roleOnlyNames[name.toLowerCase()]) name = '';

    return name ? `${name} | ${role}` : role;
};

// ==========================================
// 🔔 1. 通知系統邏輯 (保留鈴鐺與紅點，關閉彈窗)
// ==========================================
const NOTIF_STORAGE_KEY = 'app_notifications';

function getNotificationStorageKey() {
    return `${NOTIF_STORAGE_KEY}_${currentUser?.username || 'guest'}`;
}

function getStoredNotifications() {
    const stored = localStorage.getItem(getNotificationStorageKey());
    if (!stored) return [];
    try {
        const parsed = JSON.parse(stored);
        return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
        localStorage.removeItem(getNotificationStorageKey());
        return [];
    }
}

function renderNotificationList() {
    const list = document.getElementById('notification-list');
    const btn = document.getElementById('btn-notification');
    if (!list || !btn) return;

    btn.style.position = 'relative';

    const notifications = getStoredNotifications();
    const hasUnread = notifications.some(n => !n.read);

    // 🟢 鈴鐺紅點邏輯 (保留)
    if (hasUnread) {
        btn.innerHTML = `<i class="far fa-bell"></i><span class="position-absolute top-0 start-100 translate-middle p-1 bg-danger border border-light rounded-circle" style="width: 10px; height: 10px; z-index: 10;"></span>`;
    } else {
        btn.innerHTML = `<i class="far fa-bell"></i>`;
    }

    if (notifications.length === 0) {
        list.innerHTML = `
            <div class="notif-empty text-center py-4">
                <i class="far fa-bell-slash fa-2x mb-2" style="color:#cbd5e1;"></i>
                <p class="mb-0 small text-muted">目前沒有新通知</p>
            </div>`;
        return;
    }

    let html = '';
    notifications.forEach(n => {
        let iconName = 'fas fa-bell';
        let iconBg = '#3b82f6';

        if (n.type === 'calendar') { iconName = 'fas fa-calendar-alt'; iconBg = '#f59e0b'; }
        else if (n.type === 'record') { iconName = 'fas fa-file-medical'; iconBg = '#3b82f6'; }
        else if (n.type === 'iep') { iconName = 'fas fa-bullseye'; iconBg = '#10b981'; }
        else if (n.type === 'message') { iconName = 'fas fa-comments'; iconBg = '#8b5cf6'; }
        else if (n.type === 'question') { iconName = 'fas fa-question-circle'; iconBg = '#06b6d4'; }
        else if (n.type === 'home_log') { iconName = 'fas fa-home'; iconBg = '#ef4444'; }

        const date = new Date(n.time);
        const timeStr = `${date.getMonth() + 1}/${date.getDate()} ${date.getHours().toString().padStart(2, '0')}:${date.getMinutes().toString().padStart(2, '0')}`;

        html += `
            <li class="notif-item p-3 border-bottom d-flex align-items-center" onclick="markAsRead(${n.id})" style="cursor: pointer; background-color: ${n.read ? '#ffffff' : '#f8fafc'}; transition: background-color 0.2s;">
                <div class="d-flex align-items-center justify-content-center text-white me-3 flex-shrink-0" style="width: 36px; height: 36px; border-radius: 50%; background-color: ${iconBg};">
                    <i class="${iconName}"></i>
                </div>
                <div class="flex-grow-1 pe-2">
                    <div class="fw-bold text-dark" style="font-size: 0.9rem;">${n.text}</div>
                    <div class="text-muted" style="font-size: 0.75rem; margin-top: 2px;">${timeStr}</div>
                </div>
                ${!n.read ? '<span class="bg-danger rounded-circle flex-shrink-0" style="width:8px; height:8px;"></span>' : ''}
            </li>
        `;
    });
    list.innerHTML = html;
}

function addNotification(type, text) {
    const notifications = getStoredNotifications();
    const newNotif = {
        id: Date.now(),
        type: type,
        text: text,
        time: new Date().toISOString(),
        read: false
    };
    notifications.unshift(newNotif);
    if (notifications.length > 20) notifications.pop();
    localStorage.setItem(getNotificationStorageKey(), JSON.stringify(notifications));
    renderNotificationList();

    // 🟢 已經把原本寫在這裡的 Swal.fire(toast: true) 徹底刪除了！
    // 所以現在只會把通知存入鈴鐺選單，畫面絕對不會再跳出任何彈窗干擾。
}

function toggleNotificationMenu() {
    const menu = document.getElementById('notification-menu');
    if (menu) {
        renderNotificationList();
        menu.classList.toggle('show');
    }
}

function markAsRead(id) {
    const notifications = getStoredNotifications();
    const target = notifications.find(n => n.id === id);
    if (target) {
        target.read = true;
        localStorage.setItem(getNotificationStorageKey(), JSON.stringify(notifications));
        renderNotificationList();
    }
}

function clearAllNotifications() {
    localStorage.removeItem(getNotificationStorageKey());
    renderNotificationList();
}

document.addEventListener('click', function (e) {
    const menu = document.getElementById('notification-menu');
    const btn = document.getElementById('btn-notification');
    if (menu && menu.classList.contains('show') && !menu.contains(e.target) && (!btn || !btn.contains(e.target))) {
        menu.classList.remove('show');
    }
});

// ==========================================
// 🔗 2. Socket.io 初始化與背景同步更新
// ==========================================

if (typeof io !== 'undefined') {
    // 🟢 強制開啟 websocket 與 polling 雙通道
    socket = io(API_URL, { transports: ['websocket', 'polling'] });

    socket.on("calendar_update", () => {
        if (calendar) calendar.refetchEvents();
        if (typeof loadRecentUpdates === 'function') loadRecentUpdates(); // 🌟 觸發首頁更新
    });

    socket.on("iep_update", () => {
        const section = document.getElementById('section-iep');
        if (section && !section.classList.contains('d-none')) {
            if (typeof loadIepFiles === 'function') loadIepFiles();
            if (typeof loadIepGoals === 'function') loadIepGoals();
        }
        if (typeof loadRecentUpdates === 'function') loadRecentUpdates(); // 🌟 觸發首頁更新
    });

    socket.on("record_update", () => {
        const rSection = document.getElementById('section-records');
        if (rSection && !rSection.classList.contains('d-none')) loadRecords();
        if (typeof loadRecentUpdates === 'function') loadRecentUpdates(); // 🌟 觸發首頁更新
    });

    socket.on("message_update", () => {
        const chatBox = document.getElementById('chat-box');
        if (chatBox && !document.getElementById('section-messages').classList.contains('d-none')) {
            if (typeof loadMessages === 'function') loadMessages();
        }
        if (typeof loadRecentUpdates === 'function') loadRecentUpdates(); // 🌟 觸發首頁更新
    });

    socket.on("question_update", () => {
        const qSection = document.getElementById('section-questions');
        if (qSection && !qSection.classList.contains('d-none')) {
            if (typeof loadQuestions === 'function') loadQuestions();
        }
        if (typeof loadRecentUpdates === 'function') loadRecentUpdates(); // 🌟 觸發首頁更新
    });

    socket.on("home_log_update", (data) => {
        const hlSection = document.getElementById('section-home-log');
        // 確保不是微互動更新才重新載入整面牆，避免愛心按下去閃爍
        if (hlSection && !hlSection.classList.contains('d-none') && data && data.action !== 'reaction_update') {
            if (typeof loadHomeLogs === 'function') loadHomeLogs();
        }
        if (typeof loadRecentUpdates === 'function') loadRecentUpdates(); // 🌟 觸發首頁更新
    });

    socket.on("case_info_update", () => {
        if (typeof loadCaseInfo === 'function') loadCaseInfo();
    });
}

// ==========================================
// 🛠️ 3. 頁面邏輯與登入驗證
// ==========================================

document.addEventListener("DOMContentLoaded", async () => {
    renderNotificationList();
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape') closeWorkspaceNav();
    });

    const emptyState = document.getElementById('empty-state');
    if (emptyState) emptyState.remove();

    const sections = [
        'section-records', 
        'section-iep', 
        'section-messages', 
        'section-questions',
        'section-calendar',
        'section-home-log',
        'section-guide'
    ];
    
    sections.forEach(id => {
        const el = document.getElementById(id);
        if (el && !el.querySelector('.back-btn')) {
            const backBtn = document.createElement('div');
            backBtn.className = 'back-btn mb-4 mt-2 text-start';
            backBtn.innerHTML = `
                <button class="btn btn-outline-secondary rounded-pill px-3 shadow-sm" onclick="showSection('dashboard')" style="border-width: 2px; font-weight: bold; background-color: #f8f9fa;">
                    <i class="fas fa-arrow-left me-1"></i> 返回首頁
                </button>
            `;
            el.prepend(backBtn); 
        }
    });

    if (token) {
        await verifyToken();
    } else {
        showSection("login");
    }
});

async function verifyToken() {
    try {
        const res = await fetch(`${API_URL}/api/auth/me`, {
            headers: { "Authorization": `Bearer ${token}` }
        });
        if (res.ok) {
            currentUser = await res.json();
            renderNotificationList();
            updateUI(currentUser);
            showSection("dashboard");
            initCalendar();
            loadMessages();
            loadCaseInfo();
            
            // 🌟 加上這一行：讓系統一登入，就立刻去抓取最新的治療紀錄與居家表現日期！
            loadRecentUpdates(); 
            
        } else {
            logout();
        }
    } catch (err) {
        console.error("Auth check failed:", err);
        logout();
    }
}

function updateUI(user) {
    let roleName = '家長';
    let avatarSrc = 'sticker3.png';

    if (user.role === 'teacher') {
        roleName = '教師';
        avatarSrc = 'sticker1.png';
    } else if (user.role === 'therapist') {
        roleName = '治療師';
        avatarSrc = 'sticker2.png';
    }

    document.getElementById("nav-user-info").innerText = `${roleName} | ${user.username}`;
    document.getElementById("header-user-avatar").src = avatarSrc;

    const dashboardStats = document.querySelector('.dashboard-stats');
    if (dashboardStats) dashboardStats.dataset.role = user.role;

    const header = document.getElementById("main-nav");
    if (header) header.classList.remove("d-none");
    const workspace = document.getElementById("workspace-shell");
    if (workspace) workspace.classList.remove("d-none");

    document.querySelectorAll(".role-restricted").forEach(el => {
        const deny = (el.getAttribute("data-deny") || "")
            .split(/[,\s]+/)
            .filter(Boolean);
        el.style.display = deny.includes(user.role) ? "none" : "";
    });

    document.querySelectorAll(".role-only").forEach(el => {
        const allowedRoles = (el.getAttribute("data-allow") || "")
            .split(/[,\s]+/)
            .filter(Boolean);
        el.style.display = allowedRoles.includes(user.role) ? "" : "none";
    });
}

// ==========================================
// 🟢 4. 畫面切換控制
// ==========================================

const getAuthHeaders = (extraHeaders = {}) => ({
    Authorization: `Bearer ${token}`,
    ...extraHeaders
});

async function apiRequest(url, options = {}) {
    const { headers = {}, body, ...rest } = options;
    const isFormData = body instanceof FormData;
    const mergedHeaders = {
        ...headers,
        ...(isFormData ? {} : { 'Content-Type': headers['Content-Type'] || 'application/json' })
    };

    return fetch(url, {
        ...rest,
        body,
        headers: getAuthHeaders(mergedHeaders)
    });
}

const getSectionElement = (id) => document.getElementById(id);

const SECTION_LOADERS = {
    messages: () => safeCall(loadMessages),
    questions: () => safeCall(loadQuestions),
    records: () => safeCall(loadRecords),
    iep: () => { safeCall(loadIepFiles); safeCall(loadIepGoals); },
    'home-log': () => safeCall(loadHomeLogs),
    guide: () => safeCall(loadSystemQA)
};

function loadSectionData(sectionId) {
    if (sectionId in SECTION_LOADERS) {
        SECTION_LOADERS[sectionId]?.();
    }

    if (sectionId === 'calendar' && calendar) {
        setTimeout(() => calendar.render(), 100);
    }
}

window.addEventListener('popstate', function (event) {
    const section = event.state ? event.state.section : 'dashboard';
    executeShowSection(section);
});

function showSection(sectionId) {
    history.pushState({ section: sectionId }, '', '#' + sectionId);
    executeShowSection(sectionId);
}

function updateWorkspaceNav(sectionId) {
    document.querySelectorAll('[data-workspace-section]').forEach(button => {
        const isActive = button.dataset.workspaceSection === sectionId;
        button.classList.toggle('active', isActive);
        if (isActive) button.setAttribute('aria-current', 'page');
        else button.removeAttribute('aria-current');
    });
}

function closeWorkspaceNav() {
    const sidebar = document.getElementById('workspace-sidebar');
    const backdrop = document.getElementById('workspace-backdrop');
    const menuButton = document.getElementById('workspace-menu-btn');
    if (sidebar) sidebar.classList.remove('is-open');
    if (backdrop) backdrop.classList.remove('is-visible');
    if (menuButton) menuButton.setAttribute('aria-expanded', 'false');
    document.body.classList.remove('workspace-nav-open');
}

function toggleWorkspaceNav() {
    const sidebar = document.getElementById('workspace-sidebar');
    const backdrop = document.getElementById('workspace-backdrop');
    const menuButton = document.getElementById('workspace-menu-btn');
    if (!sidebar) return;

    const isOpen = sidebar.classList.toggle('is-open');
    if (backdrop) backdrop.classList.toggle('is-visible', isOpen);
    if (menuButton) menuButton.setAttribute('aria-expanded', String(isOpen));
    document.body.classList.toggle('workspace-nav-open', isOpen);
}

function navigateWorkspace(sectionId) {
    closeWorkspaceNav();
    showSection(sectionId);
}

function executeShowSection(sectionId) {
    updateWorkspaceNav(sectionId);
    APP_SECTIONS.forEach(id => {
        const el = getSectionElement(id);
        if (el) el.classList.add('d-none');
    });

    if (sectionId === 'login') {
        const loginSection = getSectionElement('login-section');
        if (loginSection) loginSection.classList.remove('d-none');
        return;
    }

    if (sectionId === 'dashboard') {
        const dashboardSection = getSectionElement('dashboard-section');
        if (dashboardSection) dashboardSection.classList.remove('d-none');
        return;
    }

    const contentArea = getSectionElement('content-area');
    if (contentArea) contentArea.classList.remove('d-none');

    const targetSection = getSectionElement('section-' + sectionId);
    if (targetSection) targetSection.classList.remove('d-none');

    loadSectionData(sectionId);
}

// ==========================================
// 🧑‍🎓 個案資料邏輯
// ==========================================

// 計算年齡的輔助函數
function calculateAge(birthdayString) {
    if (!birthdayString) return "";
    const today = new Date();
    const birthDate = new Date(birthdayString);
    let age = today.getFullYear() - birthDate.getFullYear();
    const m = today.getMonth() - birthDate.getMonth();
    if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) {
        age--;
    }
    return age;
}

// 載入個案資料並顯示在主畫面與彈窗
// 載入個案資料並顯示在主畫面與彈窗
async function loadCaseInfo() {
    try {
        const res = await apiRequest(`${API_URL}/api/case_info`);
        if (!res.ok) throw new Error(`載入個案資料失敗 (${res.status})`);
        const json = await res.json();
        const caseData = json.data;
        if (!caseData) throw new Error('個案資料格式不正確');

        // 1. 首頁卡片
        if (document.getElementById('display-case-name')) document.getElementById('display-case-name').innerText = caseData.name || "未設定";
        if (document.getElementById('display-case-grade')) document.getElementById('display-case-grade').innerText = caseData.grade || "-";
        const syncStatus = document.getElementById('dashboard-case-sync-status');
        if (syncStatus) syncStatus.innerHTML = '<i class="fas fa-circle-check me-1"></i>個案資料已同步';
        document.querySelectorAll('.feature-case-name').forEach(el => {
            el.innerText = caseData.name || "未設定";
        });
        document.querySelectorAll('.feature-case-grade').forEach(el => {
            el.innerText = caseData.grade || "年級未設定";
        });
        
        if (caseData.birthday) {
            if (document.getElementById('display-case-birthday')) document.getElementById('display-case-birthday').innerText = caseData.birthday.replace(/-/g, '/');
            if (document.getElementById('display-case-age')) document.getElementById('display-case-age').innerText = `(${calculateAge(caseData.birthday)}歲)`;
        } else {
            if (document.getElementById('display-case-birthday')) document.getElementById('display-case-birthday').innerText = "--/--/--";
            if (document.getElementById('display-case-age')) document.getElementById('display-case-age').innerText = "";
        }

        // 2. 檢視視窗防呆填入
        const setText = (id, text) => { const el = document.getElementById(id); if (el) el.innerText = text; };
        setText('view-name', caseData.name || "未設定");
        setText('view-grade', caseData.grade || "-");
        setText('view-birthday', caseData.birthday || "--/--/--");
        setText('view-understanding', caseData.understanding || "尚未填寫");
        setText('view-expression', caseData.expression || "尚未填寫");
        setText('view-communication', caseData.communication || "尚未填寫");

        // 3. 編輯視窗防呆填入
        const setVal = (id, val) => { const el = document.getElementById(id); if (el) el.value = val || ""; };
        setVal('input-case-name', caseData.name);
        setVal('input-case-grade', caseData.grade);
        setVal('input-case-birthday', caseData.birthday);
        setVal('input-understanding', caseData.understanding);
        setVal('input-expression', caseData.expression);
        setVal('input-communication', caseData.communication);
        
    } catch (err) {
        console.error("載入個案資料失敗", err);
        const caseName = document.getElementById('display-case-name');
        const syncStatus = document.getElementById('dashboard-case-sync-status');
        if (caseName) caseName.innerText = '個案資料暫時無法載入';
        if (syncStatus) syncStatus.innerHTML = '<i class="fas fa-triangle-exclamation me-1"></i>個案資料載入失敗';
        document.querySelectorAll('.feature-case-name').forEach(el => {
            el.innerText = "個案資料暫時無法載入";
        });
        document.querySelectorAll('.feature-case-grade').forEach(el => {
            el.innerText = "";
        });
    }
}

// 修正 Bootstrap 彈窗多重 Backdrop 崩潰問題
window.openViewCaseModal = function() {
    const modalEl = document.getElementById('viewCaseModal');
    if(modalEl) bootstrap.Modal.getOrCreateInstance(modalEl).show();
};

window.openEditCaseModal = function() {
    const viewModalEl = document.getElementById('viewCaseModal');
    if (viewModalEl && viewModalEl.classList.contains('show')) {
        bootstrap.Modal.getInstance(viewModalEl).hide();
    }
    
    setTimeout(() => {
        const editModalEl = document.getElementById('editCaseModal');
        if(editModalEl) bootstrap.Modal.getOrCreateInstance(editModalEl).show();
    }, 300);
};

// 送出編輯資料
window.submitCaseEdit = async function() {
    const getVal = (id) => document.getElementById(id)?.value.trim() || '';
    
    const payload = {
        name: getVal('input-case-name'),
        grade: getVal('input-case-grade'),
        birthday: document.getElementById('input-case-birthday')?.value || '',
        understanding: getVal('input-understanding'),
        expression: getVal('input-expression'),
        communication: getVal('input-communication')
    };

    if (!payload.name) return Swal.fire('提示', '請至少填寫個案姓名', 'warning');

    try {
        const res = await apiRequest(`${API_URL}/api/case_info`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        if (res.ok) {
            const editModalEl = document.getElementById('editCaseModal');
            if (editModalEl) {
                const editModal = bootstrap.Modal.getInstance(editModalEl);
                if (editModal) editModal.hide();
            }
            Swal.fire({ icon: 'success', title: '更新成功', timer: 1500, showConfirmButton: false });
            loadCaseInfo(); 
        } else {
            throw new Error('更新失敗');
        }
    } catch (err) {
        Swal.fire({ icon: 'error', title: '更新失敗', text: '請確認網路連線' });
    }
};
// ==========================================
// 💡 提問與回覆：角色視覺對照輔助函數
// ==========================================
function getRoleVisuals(roleString) {
    let avatar = 'sticker3.png';
    let className = 'text-warning';
    if (roleString && roleString.includes('教師')) {
        avatar = 'sticker1.png';
        className = 'text-primary';
    } else if (roleString && roleString.includes('治療師')) {
        avatar = 'sticker2.png';
        className = 'text-success';
    }
    return {
        avatar: `<img src="${avatar}" class="role-avatar" alt="角色頭像" style="width:24px;height:24px;max-width:24px;max-height:24px;object-fit:contain;vertical-align:middle;">`,
        class: className
    };
}

const getQuestionRoleLabel = (role = '') => {
    if (role === 'teacher' || String(role).includes('教師') || String(role).includes('老師')) return '教師';
    if (role === 'therapist' || String(role).includes('治療師')) return '治療師';
    if (role === 'parents' || String(role).includes('家長')) return '家長';
    return '回覆者';
};

const getQuestionTargetRoles = (target = '') => {
    const targetText = String(target || '所有人');
    if (targetText.includes('所有人')) return ['所有人'];

    return [...new Set(
        targetText
            .split(/[,，、]/)
            .map(item => getQuestionRoleLabel(item.trim()))
            .filter(role => role !== '回覆者')
    )];
};

const cleanQuestionPersonName = (name = '', role = '') => {
    const roleLabel = getQuestionRoleLabel(role);
    const rolePattern = roleLabel === '教師' ? '(?:教師|老師)' : roleLabel;
    const cleanedName = String(name)
        .replace(/\s*[|｜]\s*/g, ' ')
        .replace(new RegExp(`\\s*[（(]\\s*${rolePattern}\\s*[)）]`, 'g'), '')
        .replace(new RegExp(`\\s*${rolePattern}\\s*$`), '')
        .trim();
    return cleanedName || roleLabel;
};

// ==========================================
// 💬 提問與回覆：提問視窗 (自動隱藏自己的身分)
// ==========================================
function openQuestionModal() {
    const roleLabel = getUserRoleLabel(currentUser?.role);
    let checkboxesHtml = '';
    
    // 如果登入者不是該身分，才顯示該選項
    if (roleLabel !== '教師') {
        checkboxesHtml += `<div class="form-check"><input class="form-check-input q-target-cb" type="checkbox" value="教師" id="q-tgt-teacher"><label class="form-check-label" for="q-tgt-teacher" style="cursor: pointer;"><img src="sticker1.png" class="role-avatar" alt="教師頭像">教師</label></div>`;
    }
    if (roleLabel !== '治療師') {
        checkboxesHtml += `<div class="form-check"><input class="form-check-input q-target-cb" type="checkbox" value="治療師" id="q-tgt-therapist"><label class="form-check-label" for="q-tgt-therapist" style="cursor: pointer;"><img src="sticker2.png" class="role-avatar" alt="治療師頭像">治療師</label></div>`;
    }
    if (roleLabel !== '家長') {
        checkboxesHtml += `<div class="form-check"><input class="form-check-input q-target-cb" type="checkbox" value="家長" id="q-tgt-parents"><label class="form-check-label" for="q-tgt-parents" style="cursor: pointer;"><img src="sticker3.png" class="role-avatar" alt="家長頭像">家長</label></div>`;
    }

    Swal.fire({
        title: '新增提問',
        html: `
            <div class="mb-3 text-start" style="width: 80%; margin: 0 auto;">
                <label class="form-label text-secondary small fw-bold mb-2">選擇提問對象 (可複選)：</label>
                <div class="d-flex justify-content-start gap-4 mb-3">
                    ${checkboxesHtml}
                </div>
            </div>
            <textarea id="swal-q-text" class="swal2-textarea mt-0" placeholder="請輸入您的問題..." style="width: 80%; border-radius: 12px;"></textarea>
        `,
        showCancelButton: true,
        confirmButtonText: '<i class="fas fa-paper-plane me-1"></i> 送出提問',
        cancelButtonText: '取消',
        customClass: { confirmButton: 'btn btn-primary rounded-pill px-4', cancelButton: 'btn btn-light rounded-pill px-4' },
        buttonsStyling: false,
        preConfirm: () => {
            const checkedBoxes = document.querySelectorAll('.q-target-cb:checked');
            const targets = Array.from(checkedBoxes).map(cb => cb.value).join(', ');
            const question = document.getElementById('swal-q-text').value.trim();

            if (!targets) { Swal.showValidationMessage('請至少勾選一個提問對象！'); return false; }
            if (!question) { Swal.showValidationMessage('問題內容不能為空白！'); return false; }
            return { target_role: targets, question: question };
        }
    }).then(async (result) => {
        if (result.isConfirmed) {
            try {
                const res = await fetch(`${API_URL}/api/questions`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
                    body: JSON.stringify(result.value)
                });
                if (res.ok) {
                    Swal.fire({ icon: 'success', title: '成功', text: '提問已送出！', timer: 1500, showConfirmButton: false });
                    loadQuestions();
                } else throw new Error('伺服器錯誤');
            } catch (err) { Swal.fire('錯誤', '送出失敗，請檢查網路連線', 'error'); }
        }
    });
}

// ==========================================
// 💬 提問與回覆：三欄式網格載入與刪除權限判斷
// ==========================================
async function loadQuestions() {
    try {
        const res = await apiRequest(`${API_URL}/api/questions`);
        const json = await res.json();
        const list = document.getElementById("questions-list");
        if (!list) return;

        if (!json.data || json.data.length === 0) {
            list.innerHTML = '<div class="text-center py-5 text-muted"><i class="far fa-comments fa-3x mb-3"></i><p>目前尚無任何提問紀錄</p></div>';
            return;
        }

        const sortedQuestions = json.data.sort((a, b) => {
            const aHasReply = (a.reply && a.reply.trim() !== "");
            const bHasReply = (b.reply && b.reply.trim() !== "");
            if (!aHasReply && bHasReply) return -1; 
            if (aHasReply && !bHasReply) return 1;  
            return new Date(b.date) - new Date(a.date);
        });
        
        list.innerHTML = sortedQuestions.map(q => {
            const targetRoles = getQuestionTargetRoles(q.target_role);
            const targetStr = targetRoles.join(', ');
            const askerRole = getQuestionRoleLabel(q.asker_role || q.asker_name);
            const askerStr = cleanQuestionPersonName(q.asker_name, askerRole);
            let safeReply = encodeURIComponent(q.reply || '');

            const askerVis = getRoleVisuals(askerRole);
            const hasReply = q.reply && q.reply.trim() !== "";

            const statusBg = hasReply ? '#ecfdf5' : '#fffbeb'; 
            const statusColor = hasReply ? '#059669' : '#d97706'; 
            const statusIcon = hasReply ? 'fa-check-circle' : 'fa-hourglass-half';
            const statusText = hasReply ? '已回覆' : '待回覆';
            const statusBorder = hasReply ? '#10b981' : '#f59e0b';

            // 🟢 智慧刪除權限判斷 (提問區)：
            // 1. 嚴格比對帳號 username (針對新資料)
            // 2. 若為舊測試資料且只顯示身分，則放行同身分者刪除 (方便清理測試資料)
            const canDeleteQuestion = currentUser && (
                q.asker_username === currentUser.username || 
                q.asker_name === currentUser.name ||
                (askerStr === '教師' && currentUser.role === 'teacher') ||
                (askerStr === '治療師' && currentUser.role === 'therapist') ||
                (askerStr === '家長' && currentUser.role === 'parents')
            );
            const deleteQuestionBtn = canDeleteQuestion ? `<button class="btn btn-link text-danger p-0 ms-3" onclick="deleteQuestion('${q.id}')" title="刪除此提問"><i class="fas fa-trash-alt"></i></button>` : '';

            // 1. 中間欄：提問區
            const questionHtml = `
                <div class="d-flex justify-content-between align-items-center mb-3 pb-2 border-bottom">
                    <div class="fw-bold text-dark d-flex align-items-center">
                        ${askerVis.avatar} <span class="ms-2">${askerStr}</span> <span class="text-muted ms-2 fw-normal small">提問</span>
                    </div>
                    <div class="d-flex align-items-center">
                        <div class="text-muted small">${q.date}</div>
                        ${deleteQuestionBtn}
                    </div>
                </div>
                <div class="text-dark mb-4" style="white-space: pre-wrap; line-height: 1.6; font-size: 1.05rem;">${q.question}</div>
                <div class="mt-auto text-secondary small bg-light p-2 rounded border">
                    <i class="fas fa-bullseye me-1 text-primary"></i>指定回覆：<span class="fw-bold">${targetStr}</span>
                </div>
            `;

            // 2. 右側欄：回覆區
            let replyHtml = '';
            if (hasReply) {
                const replyList = q.reply.split('[SPLIT]');
                const repliesContent = replyList.map((r, index) => {
                    let roleName = '回覆者'; let replyName = q.replier_name || '回覆者'; let replyText = r;

                    if (r.startsWith('[REPLY]')) {
                        const contentPart = r.replace('[REPLY]', '');
                        const parts = contentPart.split('|');
                        if (parts.length >= 3) {
                            roleName = parts[0]; replyName = parts[1]; replyText = parts.slice(2).join('|');
                        }
                    }

                    const replyRole = getQuestionRoleLabel(roleName === '回覆者' ? replyName : roleName);
                    replyName = cleanQuestionPersonName(replyName, replyRole);
                    const rVis = getRoleVisuals(replyRole);

                    // 🟢 智慧刪除權限判斷 (回覆區)
                    const canDeleteReply = currentUser && (
                        replyName === currentUser.name || 
                        replyName === currentUser.username || 
                        (replyName === '教師' && currentUser.role === 'teacher') ||
                        (replyName === '治療師' && currentUser.role === 'therapist') ||
                        (replyName === '家長' && currentUser.role === 'parents')
                    );
                    const deleteReplyBtn = canDeleteReply ? `<button class="btn btn-link text-danger p-0 ms-3" onclick="deleteQuestionReply('${q.id}', ${index})" title="刪除此回覆"><i class="fas fa-times"></i></button>` : '';

                    return `
                    <div class="mb-3 bg-white p-3 rounded-3 shadow-sm border-start border-3 border-success">
                        <div class="d-flex justify-content-between align-items-center mb-2 border-bottom pb-2">
                            <div class="fw-bold text-dark d-flex align-items-center" style="font-size: 0.9rem;">
                                ${rVis.avatar} <span class="ms-2">${replyName}</span> <span class="ms-2 text-muted fw-normal small">回覆</span>
                            </div>
                            <div>${deleteReplyBtn}</div>
                        </div>
                        <div class="text-dark" style="white-space: pre-wrap; line-height: 1.5;">${replyText}</div>
                    </div>`;
                }).join('');

                replyHtml = `
                    <div class="d-flex flex-column h-100">
                        <div class="flex-grow-1">${repliesContent}</div>
                        <div class="text-end mt-3 pt-3 border-top border-light">
                            <button class="btn btn-outline-success btn-sm rounded-pill px-4 fw-bold bg-white shadow-sm" onclick="openReplyModal('${q.id}', '${safeReply}')">
                                <i class="fas fa-plus me-1"></i> 補充回覆
                            </button>
                        </div>
                    </div>
                `;
            } else {
                replyHtml = `
                    <div class="h-100 d-flex flex-column justify-content-center align-items-center text-muted py-5">
                        <i class="fas fa-comment-dots fa-3x mb-3" style="color: #cbd5e1;"></i>
                        <p class="mb-3 small fw-bold">等待 ${targetStr} 進行回覆</p>
                        <button class="btn btn-primary rounded-pill px-4 fw-bold shadow-sm" onclick="openReplyModal('${q.id}', '${safeReply}')">
                            <i class="fas fa-reply me-1"></i> 立即回覆
                        </button>
                    </div>
                `;
            }

            // 3. 組合三欄式卡片
            return `
            <div class="card mb-4 shadow-sm border-0" style="border-radius: 12px; overflow: hidden;">
                <div class="row g-0 align-items-stretch" style="min-height: 200px;">
                    
                    <div class="col-12 col-md-2 d-flex flex-row flex-md-column justify-content-center align-items-center p-3 border-bottom border-md-bottom-0" 
                         style="background-color: ${statusBg}; border-left: 6px solid ${statusBorder};">
                        <i class="fas ${statusIcon} fa-2x mb-0 mb-md-2 me-3 me-md-0" style="color: ${statusColor};"></i>
                        <span class="fw-bold" style="color: ${statusColor}; font-size: 1.15rem; letter-spacing: 1px;">${statusText}</span>
                    </div>
                    
                    <div class="col-12 col-md-5 p-4 bg-white border-end d-flex flex-column">
                        ${questionHtml}
                    </div>

                    <div class="col-12 col-md-5 p-4" style="background-color: #f8fafc;">
                        ${replyHtml}
                    </div>
                    
                </div>
            </div>
            `;
        }).join('');
        
    } catch (err) { console.error("Load questions failed:", err); }
}

// 刪除整筆提問
window.deleteQuestion = async function(id) {
    const result = await Swal.fire({
        title: '確定要刪除這筆提問嗎？',
        text: "刪除後，所有的回覆也會一併消失喔！",
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#d33',
        cancelButtonColor: '#3085d6',
        confirmButtonText: '是的，刪除',
        cancelButtonText: '取消'
    });

    if (result.isConfirmed) {
        try {
            const res = await apiRequest(`${API_URL}/api/questions/${id}`, { method: 'DELETE' });
            if (res.ok) {
                Swal.fire({ icon: 'success', title: '已刪除', timer: 1500, showConfirmButton: false });
                loadQuestions();
            } else throw new Error('刪除失敗');
        } catch (err) { Swal.fire('錯誤', err.message, 'error'); }
    }
};

// 刪除單筆回覆
window.deleteQuestionReply = async function(questionId, replyIndex) {
    const result = await Swal.fire({
        title: '確定要收回您的回覆嗎？',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#d33',
        cancelButtonColor: '#3085d6',
        confirmButtonText: '是的，收回',
        cancelButtonText: '取消'
    });

    if (result.isConfirmed) {
        try {
            const resQ = await apiRequest(`${API_URL}/api/questions`);
            const jsonQ = await resQ.json();
            const question = jsonQ.data.find(q => q.id === questionId);
            if (!question) return;

            let replyList = question.reply.split('[SPLIT]');
            replyList.splice(replyIndex, 1); // 抽出該筆回覆
            const newReplyStr = replyList.join('[SPLIT]'); // 重新組合

            const res = await apiRequest(`${API_URL}/api/questions/${questionId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ reply: newReplyStr })
            });

            if (res.ok) {
                Swal.fire({ icon: 'success', title: '回覆已收回', timer: 1500, showConfirmButton: false });
                loadQuestions();
            } else throw new Error('刪除失敗');
        } catch (err) { Swal.fire('錯誤', err.message, 'error'); }
    }
};

function openReplyModal(questionId, encodedExistingReply) {
    const existingReply = encodedExistingReply ? decodeURIComponent(encodedExistingReply) : '';

    Swal.fire({
        title: '新增回覆',
        input: 'textarea',
        inputPlaceholder: '請輸入您的回覆內容...',
        showCancelButton: true,
        confirmButtonText: '送出回覆',
        cancelButtonText: '取消',
        preConfirm: (text) => {
            if (!text || !text.trim()) {
                Swal.showValidationMessage('回覆內容不能為空白！');
                return false;
            }
            return text.trim();
        }
    }).then(async (result) => {
        if (result.isConfirmed) {
            const roleName = getUserRoleLabel(currentUser?.role);
            const newReplyBlock = `[REPLY]${roleName}|${currentUser.name || currentUser.username}|${result.value}`;
            const finalReply = existingReply ? (existingReply + '[SPLIT]' + newReplyBlock) : newReplyBlock;

            try {
                const res = await apiRequest(`${API_URL}/api/questions/${questionId}`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ reply: finalReply })
                });

                if (res.ok) {
                    Swal.fire('成功', '回覆已新增！', 'success');
                    loadQuestions();
                } else throw new Error('伺服器錯誤');
            } catch (err) {
                console.error(err);
                Swal.fire('錯誤', '送出失敗，請確認後端是否開啟', 'error');
            }
        }
    });
}

async function loadRecords() {
    try {
        const res = await apiRequest(`${API_URL}/api/records`);
        const json = await res.json();
        const list = document.getElementById("record-list");
        if (!list) return;

        if (!json.data || json.data.length === 0) {
            list.innerHTML = '<div class="text-center text-muted py-5">暫無治療紀錄</div>';
            return;
        }

        const sortedRecords = json.data.sort((a, b) => new Date(b.date) - new Date(a.date));
        list.innerHTML = sortedRecords.map(r => {
            let learningContent = [];
            if (r.comp_content) learningContent.push(`語言理解`);
            if (r.exp_content) learningContent.push(`語言表達`);
            if (r.art_content) learningContent.push(`構音練習`);
            if (r.comm_content) learningContent.push(`溝通互動`);
            let learningStr = learningContent.length > 0 ? learningContent.join(' / ') : '無';

            // 解析回覆陣列
            const repliesArray = r.replies ? JSON.parse(r.replies) : [];
            const repliesHtml = repliesArray.map(reply => {
                const replyDisplay = formatHomeAuthor(reply.author);
                const replyAvatar = getRoleVisuals(replyDisplay).avatar;
                return `
                <div class="bg-light p-3 rounded-3 mb-2 ms-4 border-start border-3 border-primary">
                    <div class="d-flex justify-content-between align-items-center mb-1">
                        <span class="fw-bold small text-dark">${replyAvatar} ${replyDisplay}</span>
                        <span class="text-muted" style="font-size: 0.75rem;">${new Date(reply.timestamp).toLocaleString('zh-TW', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                    <p class="mb-0 small text-secondary" style="white-space: pre-wrap;">${reply.text}</p>
                </div>
                `;
            }).join('');

            return `
            <div class="card border-0 shadow-sm mb-4" style="border-radius: 12px; overflow: hidden; background-color: #ffffff;">
                <div class="card-header d-flex justify-content-between align-items-center py-3" style="background-color: #3b82f6; border-bottom: none;">
                    <div class="fw-bold text-white fs-6" style="letter-spacing: 1px;">
                        <i class="fas fa-file-medical me-2"></i>治療紀錄
                    </div>
                    <!-- 日期顯示在這裡 -->
                    <span class="badge bg-white text-primary rounded-pill px-3 py-1 shadow-sm" style="font-size: 0.85rem;">${r.date}</span>
                </div>
                
                <div class="card-body p-4">
                    <div class="row mb-4">
                        <!-- 形式 -->
                        <div class="col-4 border-end">
                            <div class="text-muted small fw-bold mb-1" style="letter-spacing: 1px;">形式</div>
                            <span class="badge rounded-pill px-3 py-2" style="background-color: #f1f5f9; color: #475569; font-weight: 600; font-size: 0.9rem;">
                                ${r.session_Type || '未填寫'}
                            </span>
                        </div>
                        <!-- 🟢 新增：時長 -->
                        <div class="col-4 border-end ps-3">
                            <div class="text-muted small fw-bold mb-1" style="letter-spacing: 1px;">時長</div>
                            <div class="text-dark fw-bold" style="font-size: 1.05rem;">${r.duration ? r.duration + ' 分鐘' : '未填寫'}</div>
                        </div>
                        <!-- 參與度 -->
                        <div class="col-4 ps-3">
                            <div class="text-muted small fw-bold mb-1" style="letter-spacing: 1px;">參與度</div>
                            <div class="text-dark fw-bold" style="font-size: 1.05rem;">${r.participation || '無'}</div>
                        </div>
                    </div>

                    <div class="mb-4 p-3 rounded" style="background-color: #f8fafc; border-left: 5px solid #cbd5e1;">
                        <div class="text-muted small fw-bold mb-1" style="letter-spacing: 1px;">本堂教學領域</div>
                        <div class="text-dark fw-bold fs-6" style="line-height: 1.6;">${learningStr}</div>
                    </div>

                    <!-- 條件判斷：有填寫「階段性評估」時，才顯示這個高亮專屬區塊 -->
                    ${r.assessment ? `
                    <div class="mb-4 p-3 rounded shadow-sm" style="background-color: #f0f9ff; border: 1px solid #bae6fd; border-left: 5px solid #0ea5e9;">
                        <div class="text-info small fw-bold mb-2"><i class="fas fa-search me-1"></i>階段性能力評估摘要</div>
                        <p class="text-dark mb-0" style="line-height: 1.6; white-space: pre-wrap;">${r.assessment}</p>
                    </div>
                    ` : ''}

                    <div class="mb-3">
                        <div class="text-muted small fw-bold mb-1"><i class="fas fa-bullseye text-warning me-1"></i>本次治療目標與課後狀況</div>
                        <p class="text-dark mb-0 bg-white border rounded p-3" style="line-height: 1.6; border-color: #e2e8f0; white-space: pre-wrap;">
                            ${r.goals_status || '未填寫'}
                        </p>
                    </div>
                    
                    <!-- 🟢 已刪除重複的區塊，只留這一個 -->
                    <div class="mb-0">
                        <div class="text-muted small fw-bold mb-1"><i class="fas fa-school text-success me-1"></i>融入班級作息之具體建議</div>
                        <p class="text-dark mb-0 bg-white border rounded p-3" style="line-height: 1.6; border-color: #e2e8f0; white-space: pre-wrap;">
                            ${r.class_integration || r.strategies || '未填寫'}
                        </p>
                    </div>

                    <hr class="text-muted opacity-25 mt-4 mb-3">
                    
                    <!-- 留言回覆區 -->
                    <div class="record-replies-container mb-3">
                        ${repliesHtml}
                    </div>
                    
                    <div class="input-group input-group-sm mt-3">
                        <input type="text" id="record-reply-input-${r.id}" class="form-control rounded-pill-start bg-light border-0 px-3" placeholder="老師或家長可在此提問或回饋實施狀況">
                        <button class="btn btn-primary rounded-pill-end px-3 fw-bold" onclick="submitRecordReply('${r.id}')">留言</button>
                    </div>

                </div>
            </div>
            `}).join("");
    } catch (err) { console.error("Load records failed:", err); }
}

// 傳送紀錄留言
async function submitRecordReply(recordId) {
    const inputEl = document.getElementById(`record-reply-input-${recordId}`);
    const replyText = inputEl.value.trim();
    if (!replyText) return;

    try {
        inputEl.disabled = true;
        const res = await apiRequest(`${API_URL}/api/records/reply`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ recordId, replyText })
        });
        
        if (res.ok) {
            loadRecords(); // 重新載入以顯示最新回覆
        } else {
            throw new Error('回覆失敗');
        }
    } catch (err) {
        Swal.fire({ icon: 'error', title: '留言失敗', text: '請檢查網路連線' });
        inputEl.disabled = false;
    }
}

async function loadMessages() {
    try {
        const res = await apiRequest(`${API_URL}/api/messages`);
        const json = await res.json();
        const chatBox = document.getElementById("chat-box");
        if (!chatBox) return;

        chatBox.innerHTML = "";
        json.data.forEach(msg => {
            // 🟢 修正靠右判斷：比對發言帳號或是使用者全名，更加精準
            const isSelf = (currentUser && (msg.username === currentUser.username || msg.user_name === currentUser.name));
            const div = document.createElement("div");
            div.className = `msg-row ${isSelf ? "self" : "other"}`;

            let sticker = 'sticker3.png';
            let displayRole = getUserRoleLabel(msg.role || 'parents');

            if (msg.role === 'teacher') {
                sticker = 'sticker1.png';
            } else if (msg.role === 'therapist') {
                sticker = 'sticker2.png';
            }

            div.innerHTML = `
                <div class="msg-avatar"><img src="${sticker}"></div>
                <div class="msg-bubble">
                    <span class="msg-role">${displayRole}</span>
                    ${msg.message}
                </div>
            `;
            chatBox.appendChild(div);
        });
        chatBox.scrollTop = chatBox.scrollHeight;
    } catch (err) { console.error("Load messages failed", err); }
}
// 打開獨立能力評估視窗
window.openAssessmentModal = function() {
    document.getElementById('input-standalone-assessment').value = '';
    document.getElementById('form-assess-date').value = new Date().toISOString().split('T')[0];
    new bootstrap.Modal(document.getElementById('assessmentModal')).show();
};

// 送出獨立能力評估
window.submitAssessmentRecord = async function() {
    const date = document.getElementById('form-assess-date').value;
    const text = document.getElementById('input-standalone-assessment').value.trim();

    if (!text) return Swal.fire({ icon: 'warning', title: '內容不可為空', text: '請填寫評估內容！' });

    try {
        Swal.fire({ title: '建檔中...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
        
        // 刻意將 session_Type 標記為「能力評估」，以便前端渲染時可做特殊顏色區隔
        const payload = {
            date: date,
            session_Type: "能力評估",
            assessment: text,
            // 補齊後端必填的其他空欄位
            duration: "", comp_content: "", comp_perf: "", exp_content: "", exp_perf: "",
            art_content: "", art_perf: "", comm_content: "", comm_perf: "", participation: "",
            participation_oth: "", strategies: "", strategies_other: "", remarks: "", goals_status: "", class_integration: ""
        };

        const res = await apiRequest(`${API_URL}/api/records`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });

        if (res.ok) {
            bootstrap.Modal.getInstance(document.getElementById('assessmentModal')).hide();
            Swal.fire({ icon: 'success', title: '評估已建檔', timer: 1500, showConfirmButton: false });
            loadRecords(); // 重新整理治療紀錄列表
        } else {
            throw new Error('伺服器錯誤');
        }
    } catch (e) {
        Swal.fire('錯誤', '建檔失敗', 'error');
    }
};

async function loadIepFiles() {
    try {
        const res = await apiRequest(`${API_URL}/api/iep`);
        if (!res.ok) throw new Error("API Error");
        const json = await res.json();
        const list = document.getElementById("iep-list");
        if (!list) return;

        if (json.data.length === 0) {
            list.innerHTML = '<div class="col-12 text-center text-muted py-5">暫無檔案</div>';
            return;
        }

        const sortedIep = json.data.sort((a, b) => new Date(b.upload_date) - new Date(a.upload_date));
        list.innerHTML = sortedIep.map(f => `
            <div class="col-md-4">
                <div class="card p-3 shadow-sm h-100 border-0 bg-light">
                    <div class="d-flex align-items-center mb-3">
                        <i class="fas fa-file-pdf fa-2x text-danger me-3"></i>
                        <h6 class="mb-0 fw-bold text-dark text-truncate" title="${f.filename}">${f.filename}</h6>
                    </div>
                    <small class="text-muted d-block mb-1">上傳者: ${formatIepUploader(f)}</small>
                    <small class="text-muted d-block mb-3">日期: ${f.upload_date}</small>
                    <a href="${f.file_link}" target="_blank" class="btn btn-outline-danger btn-sm w-100 rounded-pill mb-2">
                        <i class="fas fa-download"></i> 下載檢閱
                    </a>
                    ${currentUser.role === 'teacher' ? `
                    <button class="btn btn-outline-secondary btn-sm w-100 rounded-pill" onclick="deleteIep('${f.id}')">
                        <i class="fas fa-trash-alt"></i> 刪除檔案
                    </button>
                    ` : ''}
                </div>
            </div>
        `).join("");
    } catch (err) { console.error(err); }
}

function formatIepUploader(file) {
    const roleLabel = normalizeRoleLabel(file.role || '');
    const rawUploader = String(file.uploaded_by || file.uploader || '').trim();
    const parts = rawUploader.split(/[|｜]/).map(part => part.trim()).filter(Boolean);
    const rawRole = parts.length > 1 ? parts.pop() : '';
    const role = normalizeRoleLabel(rawRole || roleLabel);
    const rolePattern = role === '教師' ? '(?:教師|老師)' : role;
    const roleOnlyNames = new Set(['教師', '老師', '治療師', '家長']);
    const name = parts.join(' ')
        .replace(new RegExp(`\\s*[（(]?\\s*${rolePattern}\\s*[)）]?\\s*$`), '')
        .trim();

    if (!name || roleOnlyNames.has(name)) return role;
    return `${name} | ${role}`;
}

// ==========================================
// 📅 6. 行事曆功能
// ==========================================

function initCalendar() {
    const el = document.getElementById('calendar');
    if (!el) return;

    calendar = new FullCalendar.Calendar(el, {
        initialView: 'dayGridMonth',
        locale: 'zh-tw',
        fixedWeekCount: false, //
        headerToolbar: {
            left: 'prev,next today',
            center: 'title',
            right: 'dayGridMonth,timeGridWeek'
        },
        height: 'auto',
        // 在 FullCalendar 的設定物件中加入：
        contentHeight: "auto",      // 讓內容自動適應容器
        aspectRatio: 1.8,           // 提高長寬比，數字越大越扁平 (預設為 1.35)

        events: async function(info, successCallback, failureCallback) {
            try {
                const res = await fetch(`${API_URL}/api/calendar`, {
                    headers: { "Authorization": `Bearer ${token}` }
                });
                const json = await res.json();
                
                const parsedEvents = json.data.map(e => {
                    let startDT = e.start || (e.date && e.time ? `${e.date}T${e.time}` : e.date);
                    let creatorRole = '未知';
                    if (e.role === 'teacher') creatorRole = '教師';
                    else if (e.role === 'therapist') creatorRole = '治療師';
                    else if (e.role === 'parents') creatorRole = '家長';

                    return {
                        id: e.id,
                        title: e.title,
                        start: startDT,
                        end: e.end || null,
                        backgroundColor: e.role === 'teacher' ? '#F97316' : '#10B981', 
                        borderColor: 'transparent',
                        textColor: '#ffffff',
                        display: 'block',
                        extendedProps: { creator: creatorRole }
                    };
                });
                successCallback(parsedEvents);
            } catch (err) {
                console.error("載入排程失敗:", err);
                failureCallback(err);
            }
        },

        dateClick: function(info) {
            document.getElementById('eventForm').reset();
            document.getElementById('evt-id').value = '';
            
            document.getElementById('evt-start').value = `${info.dateStr}T08:00`;
            document.getElementById('evt-end').value = `${info.dateStr}T09:00`;
            
            const delBtn = document.getElementById('btn-del-evt');
            if (delBtn) delBtn.classList.add('d-none');
            
            new bootstrap.Modal(document.getElementById('eventModal')).show();
        },

        eventClick: function(info) {
            const evt = info.event;
            
            const formatForInput = (dateObj) => {
                if (!dateObj) return '';
                const localDate = new Date(dateObj.getTime() - (dateObj.getTimezoneOffset() * 60000));
                return localDate.toISOString().slice(0, 16);
            };

            document.getElementById('evt-id').value = evt.id || '';
            document.getElementById('evt-title').value = evt.title || '';
            document.getElementById('evt-start').value = formatForInput(evt.start);
            document.getElementById('evt-end').value = formatForInput(evt.end);

            const delBtn = document.getElementById('btn-del-evt');
            if (delBtn) delBtn.classList.remove('d-none');

            new bootstrap.Modal(document.getElementById('eventModal')).show();
        }
    });
    
    calendar.render();

    const picker = document.getElementById('calendar-month-picker');
    if (picker) {
        picker.addEventListener('change', function () {
            calendar.gotoDate(this.value);
        });
    }
}

// ==========================================
// 🔑 7. 登入/登出
// ==========================================

async function login() {
    const u = document.getElementById("login-username").value;
    const p = document.getElementById("login-password").value;

    if (!u || !p) return Swal.fire("請輸入帳號密碼");

    try {
        const res = await fetch(`${API_URL}/api/auth/login`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ username: u, password: p })
        });

        const contentType = res.headers.get("content-type");
        if (!contentType || !contentType.includes("application/json")) {
            throw new Error("伺服器回應錯誤");
        }

        const data = await res.json();

        if (res.ok) {
            localStorage.setItem("token", data.token);
            token = data.token;
            location.reload();
        } else {
            Swal.fire("登入失敗", data.message || "帳號或密碼錯誤", "error");
        }
    } catch (err) {
        console.error(err);
        Swal.fire("錯誤", "伺服器連線失敗或路徑錯誤", "error");
    }
}

function logout() {
    localStorage.removeItem("token");
    location.reload();
}

document.addEventListener('keypress', function (e) {
    if (e.key === 'Enter' && !document.getElementById('login-section').classList.contains('d-none')) {
        login();
    }
});

// ==========================================
// 🔘 8. 互動功能與彈窗
// ==========================================

window.openEventModal = function () {
    document.getElementById('eventForm').reset();
    document.getElementById('evt-id').value = '';
    document.getElementById('evt-title').value = '';
    document.getElementById('evt-start').value = '';
    document.getElementById('evt-end').value = '';
    document.getElementById('btn-del-evt').classList.add('d-none');
    new bootstrap.Modal(document.getElementById('eventModal')).show();
};

window.saveEvent = async function () {
    const id = document.getElementById('evt-id').value;
    const title = document.getElementById('evt-title').value;
    let start = document.getElementById('evt-start').value;
    let end = document.getElementById('evt-end').value;

    if (!title || !start) return Swal.fire('錯誤', '標題與開始時間為必填', 'error');

    if (start && start.length === 16) start += ":00+08:00";
    if (end && end.length === 16) end += ":00+08:00";

    const method = id ? 'PUT' : 'POST';
    const url = id ? `${API_URL}/api/calendar/${id}` : `${API_URL}/api/calendar`;

    try {
        const res = await fetch(url, {
            method: method,
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ title, start, end })
        });
        if (res.ok) {
            bootstrap.Modal.getInstance(document.getElementById('eventModal')).hide();
            Swal.fire('成功', id ? '事件已更新' : '事件已新增', 'success');
            if (calendar) calendar.refetchEvents();
        } else {
            throw new Error('儲存失敗');
        }
    } catch (err) {
        Swal.fire('錯誤', err.message, 'error');
    }
};

window.deleteEvent = async function () {
    const id = document.getElementById('evt-id').value;
    if (!id) return;

    const result = await Swal.fire({
        title: '確定要刪除嗎？',
        text: "刪除後將無法還原！",
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#d33',
        cancelButtonColor: '#3085d6',
        confirmButtonText: '是的，刪除！',
        cancelButtonText: '取消'
    });

    if (result.isConfirmed) {
        try {
            const res = await fetch(`${API_URL}/api/calendar/${id}`, {
                method: 'DELETE',
                headers: { 'Authorization': `Bearer ${token}` }
            });
            if (res.ok) {
                bootstrap.Modal.getInstance(document.getElementById('eventModal')).hide();
                Swal.fire('已刪除', '事件已成功刪除', 'success');
                if (calendar) calendar.refetchEvents();
            } else {
                throw new Error('刪除失敗');
            }
        } catch (err) {
            Swal.fire('錯誤', err.message, 'error');
        }
    }
};

async function sendMessage() {
    const input = document.getElementById('msg-input');
    const text = input.value.trim();
    if (!text) return;

    try {
        const res = await fetch(`${API_URL}/api/messages`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ message: text })
        });
        if (res.ok) {
            input.value = '';
            loadMessages();
        } else throw new Error('發送失敗');
    } catch (err) { Swal.fire('錯誤', '無法連線到伺服器', 'error'); }
}

function handleEnter(e) {
    if (e.key === 'Enter') {
        e.preventDefault();
        sendMessage();
    }
}



// 全域變數：用來判斷現在是新增還是編輯
window.currentEditRecordId = null;
window.allRecordsData = [];

// 1. 載入並渲染治療紀錄列表
async function loadRecords() {
    try {
        const res = await apiRequest(`${API_URL}/api/records`);
        const json = await res.json();
        const list = document.getElementById("record-list");
        if (!list) return;

        if (!json.data || json.data.length === 0) {
            list.innerHTML = '<div class="text-center text-muted py-5">暫無治療紀錄</div>';
            return;
        }

        // 儲存至全域供編輯使用
        window.allRecordsData = json.data;
        const sortedRecords = json.data.sort((a, b) => new Date(b.date) - new Date(a.date));
        
        list.innerHTML = sortedRecords.map(r => {
            let learningContent = [];
            if (r.comp_content) learningContent.push(`語言理解`);
            if (r.exp_content) learningContent.push(`語言表達`);
            if (r.art_content) learningContent.push(`構音練習`);
            if (r.comm_content) learningContent.push(`溝通互動`);
            let learningStr = learningContent.length > 0 ? learningContent.join(' / ') : '無';

            // 安全解析回覆陣列
            let repliesArray = [];
            try {
                if (r.replies && r.replies.trim() !== '') repliesArray = JSON.parse(r.replies);
            } catch (error) { console.warn('解析留言失敗，已略過'); }

            const repliesHtml = repliesArray.map(reply => {
                const replyDisplay = formatHomeAuthor(reply.author);
                const replyAvatar = getRoleVisuals(replyDisplay).avatar;
                return `
                <div class="bg-light p-3 rounded-3 mb-2 ms-4 border-start border-3 border-primary">
                    <div class="d-flex justify-content-between align-items-center mb-1">
                        <span class="fw-bold small text-dark">${replyAvatar} ${replyDisplay}</span>
                        <span class="text-muted" style="font-size: 0.75rem;">${new Date(reply.timestamp).toLocaleString('zh-TW', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                    <p class="mb-0 small text-secondary" style="white-space: pre-wrap;">${reply.text}</p>
                </div>
                `;
            }).join('');

            // 🟢 操作選單 (僅限治療師或老師可以編輯/刪除)
            // 🟢 替換為直接呈現的實體按鈕
            let actionMenu = '';
            if (currentUser && (currentUser.role === 'therapist' || currentUser.role === 'teacher')) {
                actionMenu = `
                <div class="d-flex gap-2 ms-3">
                    <button class="btn btn-sm btn-light rounded-pill px-3 fw-bold shadow-sm" onclick="openEditRecordModal('${r.id}')" style="color: #3b82f6;">
                        <i class="fas fa-edit me-1"></i> 編輯
                    </button>
                    <button class="btn btn-sm btn-danger rounded-pill px-3 fw-bold shadow-sm" onclick="deleteRecord('${r.id}')">
                        <i class="fas fa-trash-alt me-1"></i> 刪除
                    </button>
                </div>
                `;
            }

            return `
            <div class="card border-0 shadow-sm mb-4" style="border-radius: 12px; overflow: hidden; background-color: #ffffff;">
                <div class="card-header d-flex justify-content-between align-items-center py-3" style="background-color: #3b82f6; border-bottom: none;">
                    <div class="fw-bold text-white fs-6" style="letter-spacing: 1px;">
                        <i class="fas fa-file-medical me-2"></i>治療紀錄
                    </div>
                    <div class="d-flex align-items-center">
                        <span class="badge bg-white text-primary rounded-pill px-3 py-1 shadow-sm" style="font-size: 0.85rem;">${r.date}</span>
                        ${actionMenu}
                    </div>
                </div>
                
                <div class="card-body p-4">
                    <div class="row mb-4">
                        <div class="col-4 border-end">
                            <div class="text-muted small fw-bold mb-1" style="letter-spacing: 1px;">形式</div>
                            <span class="badge rounded-pill px-3 py-2" style="background-color: #f1f5f9; color: #475569; font-weight: 600; font-size: 0.9rem;">
                                ${r.session_Type || '未填寫'}
                            </span>
                        </div>
                        <div class="col-4 border-end ps-3">
                            <div class="text-muted small fw-bold mb-1" style="letter-spacing: 1px;">時長</div>
                            <div class="text-dark fw-bold" style="font-size: 1.05rem;">${r.duration ? r.duration + ' 分鐘' : '未填寫'}</div>
                        </div>
                        <div class="col-4 ps-3">
                            <div class="text-muted small fw-bold mb-1" style="letter-spacing: 1px;">參與度</div>
                            <div class="text-dark fw-bold" style="font-size: 1.05rem;">${r.participation || '無'}</div>
                        </div>
                    </div>

                    <div class="mb-4 p-3 rounded" style="background-color: #f8fafc; border-left: 5px solid #cbd5e1;">
                        <div class="text-muted small fw-bold mb-1" style="letter-spacing: 1px;">本堂教學領域</div>
                        <div class="text-dark fw-bold fs-6" style="line-height: 1.6;">${learningStr}</div>
                    </div>

                    ${r.assessment ? `
                    <div class="mb-4 p-3 rounded shadow-sm" style="background-color: #f0f9ff; border: 1px solid #bae6fd; border-left: 5px solid #0ea5e9;">
                        <div class="text-info small fw-bold mb-2"><i class="fas fa-search me-1"></i>階段性能力評估摘要</div>
                        <p class="text-dark mb-0" style="line-height: 1.6; white-space: pre-wrap;">${r.assessment}</p>
                    </div>
                    ` : ''}

                    <div class="mb-3">
                        <div class="text-muted small fw-bold mb-1"><i class="fas fa-bullseye text-warning me-1"></i>本次治療目標與課後狀況</div>
                        <p class="text-dark mb-0 bg-white border rounded p-3" style="line-height: 1.6; border-color: #e2e8f0; white-space: pre-wrap;">
                            ${r.goals_status || '未填寫'}
                        </p>
                    </div>
                    
                    <div class="mb-0">
                        <div class="text-muted small fw-bold mb-1"><i class="fas fa-school text-success me-1"></i>融入班級作息之具體建議</div>
                        <p class="text-dark mb-0 bg-white border rounded p-3" style="line-height: 1.6; border-color: #e2e8f0; white-space: pre-wrap;">
                            ${r.class_integration || r.strategies || '未填寫'}
                        </p>
                    </div>

                    <hr class="text-muted opacity-25 mt-4 mb-3">
                    
                    <div class="record-replies-container mb-3">
                        ${repliesHtml}
                    </div>
                    
                    <div class="input-group input-group-sm mt-3">
                        <input type="text" id="record-reply-input-${r.id}" class="form-control rounded-pill-start bg-light border-0 px-3" placeholder="老師或家長可在此提問或回饋實施狀況">
                        <button class="btn btn-primary rounded-pill-end px-3 fw-bold" onclick="submitRecordReply('${r.id}')">留言</button>
                    </div>
                </div>
            </div>
            `}).join("");
    } catch (err) { console.error("Load records failed:", err); }
}

// 2. 打開「新增」表單
window.openTherapyForm = function() {
    window.currentEditRecordId = null;
    document.getElementById('therapyForm').reset();
    document.getElementById('recordModalTitle').innerHTML = '<i class="fas fa-clipboard-list me-2"></i>新增治療課紀錄';
    document.querySelectorAll('[id^="area-"]').forEach(el => el.classList.add('d-none'));
    const otherInput = document.getElementById('input-part-other');
    if (otherInput) {
        otherInput.disabled = true;
        otherInput.value = '';
    }
    new bootstrap.Modal(document.getElementById('therapyRecordModal')).show();
}

// 3. 打開「編輯」表單並回填資料
window.openEditRecordModal = function(id) {
    window.currentEditRecordId = id;
    const record = window.allRecordsData.find(r => r.id === id);
    if (!record) return;

    document.getElementById('therapyForm').reset();
    document.getElementById('recordModalTitle').innerHTML = '<i class="fas fa-edit text-primary me-2"></i>編輯治療課紀錄';

    // 回填基本資料
    document.getElementById('form-date').value = record.date;
    if (record.session_Type === '小組') document.getElementById('type-group').checked = true;
    else document.getElementById('type-indiv').checked = true;
    document.getElementById('form-duration').value = record.duration || '';

    // 回填參與狀況
    const parts = record.participation ? record.participation.split('、') : [];
    ['part-active', 'part-interest', 'part-distracted', 'part-low'].forEach(pid => {
        const el = document.getElementById(pid);
        if (el) {
            el.checked = parts.includes(el.value);
            const idx = parts.indexOf(el.value);
            if (idx > -1) parts.splice(idx, 1);
        }
    });
    if (parts.length > 0) {
        document.getElementById('check-part-other').checked = true;
        document.getElementById('input-part-other').disabled = false;
        document.getElementById('input-part-other').value = parts.join('、');
    } else {
        document.getElementById('check-part-other').checked = false;
        document.getElementById('input-part-other').disabled = true;
        document.getElementById('input-part-other').value = '';
    }

    // 回填各領域狀態函數
    const populateArea = (prefix, content, perf) => {
        if (content || perf) {
            document.getElementById(`check-${prefix}`).checked = true;
            document.getElementById(`area-${prefix}`).classList.remove('d-none');
            document.getElementById(`input-${prefix}-content`).value = content || '';
            document.getElementById(`select-${prefix}-perf`).value = perf || '';
        } else {
            document.getElementById(`check-${prefix}`).checked = false;
            document.getElementById(`area-${prefix}`).classList.add('d-none');
        }
    };

    populateArea('comp', record.comp_content, record.comp_perf);
    populateArea('exp', record.exp_content, record.exp_perf);
    populateArea('art', record.art_content, record.art_perf);
    populateArea('comm', record.comm_content, record.comm_perf);

    // 回填底部三大文字區塊
    if (record.assessment) {
        document.getElementById('check-assessment').checked = true;
        document.getElementById('area-assessment').classList.remove('d-none');
        document.getElementById('input-assessment').value = record.assessment;
    } else {
        document.getElementById('check-assessment').checked = false;
        document.getElementById('area-assessment').classList.add('d-none');
        document.getElementById('input-assessment').value = '';
    }

    document.getElementById('input-goals-status').value = record.goals_status || '';
    document.getElementById('input-class-integration').value = record.class_integration || record.strategies || '';

    new bootstrap.Modal(document.getElementById('therapyRecordModal')).show();
}

// 4. 儲存 (新增或更新) 治療紀錄
window.submitTherapyRecord = async function() {
    const date = document.getElementById('form-date').value;
    if (!date) return Swal.fire('提示', '請至少填寫課程日期', 'warning');

    let partChecked = Array.from(document.querySelectorAll('.check-part:checked')).map(cb => cb.value);
    const otherCheckbox = document.getElementById('check-part-other');
    if (otherCheckbox && otherCheckbox.checked) {
        const otherText = document.getElementById('input-part-other').value.trim();
        if (otherText) partChecked.push(otherText);
    }

    const payload = {
        date: date,
        session_Type: document.querySelector('input[name="form-type"]:checked')?.value || '',
        duration: document.getElementById('form-duration')?.value || '',
        comp_content: document.getElementById('input-comp-content')?.value || '',
        comp_perf: document.getElementById('select-comp-perf')?.value || '',
        exp_content: document.getElementById('input-exp-content')?.value || '',
        exp_perf: document.getElementById('select-exp-perf')?.value || '',
        art_content: document.getElementById('input-art-content')?.value || '',
        art_perf: document.getElementById('select-art-perf')?.value || '',
        comm_content: document.getElementById('input-comm-content')?.value || '',
        comm_perf: document.getElementById('select-comm-perf')?.value || '',
        participation: partChecked.join('、'),
        assessment: document.getElementById('input-assessment')?.value || '',
        goals_status: document.getElementById('input-goals-status')?.value || '',
        class_integration: document.getElementById('input-class-integration')?.value || ''
    };

    try {
        let res;
        if (window.currentEditRecordId) {
            // 編輯模式 (PUT)
            res = await apiRequest(`${API_URL}/api/records/${window.currentEditRecordId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
        } else {
            // 新增模式 (POST)，需帶入預設空留言陣列
            payload.replies = JSON.stringify([]);
            res = await apiRequest(`${API_URL}/api/records`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload)
            });
        }

        if (res.ok) {
            bootstrap.Modal.getInstance(document.getElementById('therapyRecordModal')).hide();
            Swal.fire('成功', window.currentEditRecordId ? '紀錄已更新！' : '治療紀錄已新增！', 'success');
            loadRecords();
        } else {
            throw new Error('儲存失敗');
        }
    } catch (e) { Swal.fire('錯誤', '儲存失敗，請檢查網路設定', 'error'); }
}

// 5. 刪除治療紀錄
window.deleteRecord = async function(id) {
    const result = await Swal.fire({
        title: '確定要刪除嗎？',
        text: "刪除後這筆紀錄與下方的所有留言將無法復原喔！",
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#d33',
        cancelButtonColor: '#3085d6',
        confirmButtonText: '是的，刪除！',
        cancelButtonText: '取消'
    });

    if (result.isConfirmed) {
        try {
            const res = await apiRequest(`${API_URL}/api/records/${id}`, {
                method: 'DELETE'
            });
            if (res.ok) {
                Swal.fire('已刪除', '紀錄已成功刪除', 'success');
                loadRecords();
            } else throw new Error('刪除失敗');
        } catch (err) {
            Swal.fire('錯誤', err.message, 'error');
        }
    }
};

function openIepUpload() {
    Swal.fire({
        title: '上傳 IEP 檔案',
        input: 'file',
        inputAttributes: {
            'accept': '.pdf,.doc,.docx',
            'aria-label': '請選擇您的檔案'
        },
        showCancelButton: true,
        confirmButtonText: '確定上傳',
        cancelButtonText: '取消',
        showLoaderOnConfirm: true,
        preConfirm: (file) => {
            if (!file) return Swal.showValidationMessage('請選擇一個檔案');
            const formData = new FormData();
            formData.append('file', file);

            return fetch(`${API_URL}/api/iep`, {
                method: 'POST',
                headers: { 'Authorization': `Bearer ${token}` },
                body: formData
            }).then(res => {
                if (!res.ok) throw new Error('伺服器錯誤');
                return res.json();
            }).catch(error => Swal.showValidationMessage(`上傳失敗，請確認後端是否支援檔案上傳`));
        },
        allowOutsideClick: () => !Swal.isLoading()
    }).then((result) => {
        if (result.isConfirmed) {
            Swal.fire('成功', '檔案已成功上傳', 'success');
            loadIepFiles();
        }
    });
}

// ==========================================
// 🤖 呼叫 AI 重點摘要功能 (精準除錯修正版)
// ==========================================
async function getAiSummary() {
    const requestController = new AbortController();
    const requestTimeout = setTimeout(() => requestController.abort(), 35000);

    try {
        Swal.fire({
            title: '正在生成 AI 摘要...',
            text: 'Gemini 正在為您統整留言板重點，請稍候（最多約 35 秒）',
            allowOutsideClick: false,
            didOpen: () => Swal.showLoading()
        });

        const res = await apiRequest(`${API_URL}/api/summary`, {
            signal: requestController.signal
        });

        const data = await res.json();

        if (res.ok) {
            const summaryBox = document.getElementById('ai-summary-box');
            const summaryContent = document.getElementById('ai-summary-content');
            if (!summaryBox || !summaryContent) {
                throw new Error('找不到 AI 摘要顯示區，請重新整理頁面後再試。');
            }

            summaryContent.textContent = data.summary || "無摘要資料";
            summaryBox.classList.remove('d-none');
            Swal.close();
        } else {
            // 🟢 精準除錯：如果後端報錯，直接顯示後端的真正錯誤訊息（如 404 或 Key 錯誤）
            throw new Error(data.error || data.message || `後端回應錯誤 (Status: ${res.status})`);
        }
    } catch (err) {
        console.error("AI 摘要生成失敗:", err);
        Swal.fire({
            title: '摘要生成失敗',
            text: err.name === 'AbortError'
                ? '摘要處理逾時，請稍後再試。'
                : err instanceof TypeError
                    ? '摘要服務目前沒有及時回應，請稍後再試。若持續發生，請檢查後端服務狀態。'
                : err.message || '無法連線至伺服器或後端發生錯誤',
            icon: 'error'
        });
    } finally {
        clearTimeout(requestTimeout);
    }
}

window.deleteIep = async function (id) {
    const result = await Swal.fire({
        title: '確定要刪除嗎？',
        text: "檔案將從雲端硬碟徹底移除，無法還原喔！",
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#d33',
        cancelButtonColor: '#3085d6',
        confirmButtonText: '是的，刪除！',
        cancelButtonText: '取消'
    });

    if (result.isConfirmed) {
        try {
            const res = await fetch(`${API_URL}/api/iep/${id}`, {
                method: 'DELETE',
                headers: { 'Authorization': `Bearer ${token}` }
            });
            if (res.ok) {
                Swal.fire('已刪除', '檔案已成功刪除', 'success');
                loadIepFiles();
            } else {
                throw new Error('刪除失敗');
            }
        } catch (err) {
            Swal.fire('錯誤', err.message, 'error');
        }
    }
};

// ==========================================
// 🏠 居家表現：圖片壓縮與發文視窗
// ==========================================

// 1. 開啟發文視窗並清空舊資料
function openHomeLogModal() {
    document.getElementById('homeLogForm').reset();
    document.getElementById('log-image-preview-container').classList.add('d-none');
    document.getElementById('log-image-base64').value = '';
    new bootstrap.Modal(document.getElementById('homeLogModal')).show();
}

// 2. 圖片選擇與壓縮處理
const logImageInput = document.getElementById('log-image-input');
if (logImageInput) {
    logImageInput.addEventListener('change', function(e) {
        const file = e.target.files[0];
        if (!file) return;

        const reader = new FileReader();
        reader.onload = function(event) {
            const img = new Image();
            img.onload = function() {
                // 設定最高 400px 寬度，確保轉換後的字串能塞進 Google Sheet 單一格內
                const canvas = document.createElement('canvas');
                const MAX_WIDTH = 400;
                let width = img.width;
                let height = img.height;

                if (width > MAX_WIDTH) {
                    height = Math.round((height * MAX_WIDTH) / width);
                    width = MAX_WIDTH;
                }

                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                
                ctx.imageSmoothingEnabled = true;
                ctx.imageSmoothingQuality = 'medium';
                ctx.drawImage(img, 0, 0, width, height);

                // 輸出 JPEG，並將畫質調降至 0.6 (60%) 以大幅縮減字串長度
                const base64String = canvas.toDataURL('image/jpeg', 0.6);
                
                // 顯示預覽圖
                document.getElementById('log-image-base64').value = base64String;
                document.getElementById('log-image-preview').src = base64String;
                document.getElementById('log-image-preview-container').classList.remove('d-none');
            };
            img.src = event.target.result;
        };
        reader.readAsDataURL(file);
    });
}

// 1. 收集資料準備送往後端 (加入標籤資料)
async function submitHomeLog() {
    const textContent = document.getElementById('log-text').value.trim();
    const imageBase64 = document.getElementById('log-image-base64').value;
    
    // 收集打勾的標籤
    const selectedTags = Array.from(document.querySelectorAll('.tag-check:checked')).map(cb => cb.value);

    if (!textContent && !imageBase64) {
        return Swal.fire({ icon: 'warning', title: '內容不可空白', text: '請填寫文字或上傳照片！' });
    }

    try {
        Swal.fire({ title: '發佈中...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
        const res = await fetch(`${API_URL}/api/home_logs`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ content: textContent, image: imageBase64, tags: selectedTags })
        });

        if (res.ok) {
            bootstrap.Modal.getInstance(document.getElementById('homeLogModal')).hide();
            Swal.fire({ icon: 'success', title: '發佈成功！', timer: 1500, showConfirmButton: false });
            loadHomeLogs();
        } else throw new Error('伺服器錯誤');
    } catch (err) { Swal.fire({ icon: 'error', title: '發佈失敗' }); }
}

// 2. 載入貼文牆 (加入標籤與互動按鈕渲染)
async function loadHomeLogs() {
    const feedContainer = document.getElementById('home-log-feed');
    if (!feedContainer) return;
    feedContainer.innerHTML = '<div class="text-center text-secondary py-4"><i class="fas fa-spinner fa-spin fa-2x"></i></div>';

    try {
        const res = await apiRequest(`${API_URL}/api/home_logs`);
        const json = await res.json();
        
        if (!json.data || json.data.length === 0) {
            feedContainer.innerHTML = `
                <div class="text-center text-muted py-5">
                    <i class="fas fa-home fa-3x mb-3" style="color: #E5E7EB;"></i>
                    <p>目前尚無居家表現紀錄</p>
                </div>`;
            return;
        }

        feedContainer.innerHTML = json.data.map(log => {
            const dateStr = new Date(log.datetime).toLocaleString('zh-TW', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
            const imageHtml = log.image ? `<img src="${log.image}" class="img-fluid rounded-3 mb-3 border" style="max-height: 300px; object-fit: contain; width: 100%;">` : '';
            const authorDisplay = formatHomeAuthor(log.author);
            const authorAvatar = getRoleVisuals(authorDisplay).avatar;
            
            const canDeleteLog = currentUser && (log.author.includes(currentUser.name) || log.author.includes(currentUser.username) || (currentUser.role === 'teacher' && log.author.includes('教師')));
            const deleteLogBtn = canDeleteLog ? `<button class="btn btn-link text-danger p-0 ms-3 text-decoration-none" onclick="deleteHomeLog('${log.id}')" title="刪除"><i class="fas fa-trash-alt"></i></button>` : '';

            // 🟢 渲染標籤
            let tagsHtml = '';
            if (log.tags && log.tags.length > 0) {
                tagsHtml = '<div class="mb-3">' + log.tags.map(t => `<span class="badge rounded-pill me-2 mb-1 log-tag-badge">${t}</span>`).join('') + '</div>';
            }

            // 🟢 解析五種互動數量與狀態
            const currUserKey = currentUser?.username;
            const readActive = log.reactions?.read?.includes(currUserKey) ? 'active' : '';
            const encourageActive = log.reactions?.encourage?.includes(currUserKey) ? 'active' : '';
            const loveActive = log.reactions?.love?.includes(currUserKey) ? 'active' : '';
            const greatActive = log.reactions?.great?.includes(currUserKey) ? 'active' : '';
            const surpriseActive = log.reactions?.surprise?.includes(currUserKey) ? 'active' : '';

            const readCount = log.reactions?.read?.length || 0;
            const encourageCount = log.reactions?.encourage?.length || 0;
            const loveCount = log.reactions?.love?.length || 0;
            const greatCount = log.reactions?.great?.length || 0;
            const surpriseCount = log.reactions?.surprise?.length || 0;

            // 🟢 渲染 5 個可愛微互動按鈕區 (加入專屬 id 以便 JS 即時修改數字)
            const reactionsHtml = `
                <div class="d-flex flex-wrap gap-2 mt-2 mb-3 border-top pt-3 border-light">
                    <button id="btn-react-${log.id}-read" class="btn reaction-btn reaction-read ${readActive}" onclick="toggleHomeLogReaction('${log.id}', 'read')">
                        👀 已閱 <span class="badge" id="badge-${log.id}-read">${readCount}</span>
                    </button>
                    <button id="btn-react-${log.id}-encourage" class="btn reaction-btn reaction-encourage ${encourageActive}" onclick="toggleHomeLogReaction('${log.id}', 'encourage')">
                        🌟 鼓勵 <span class="badge" id="badge-${log.id}-encourage">${encourageCount}</span>
                    </button>
                    <button id="btn-react-${log.id}-love" class="btn reaction-btn reaction-love ${loveActive}" onclick="toggleHomeLogReaction('${log.id}', 'love')">
                        💖 愛心 <span class="badge" id="badge-${log.id}-love">${loveCount}</span>
                    </button>
                    <button id="btn-react-${log.id}-great" class="btn reaction-btn reaction-great ${greatActive}" onclick="toggleHomeLogReaction('${log.id}', 'great')">
                        👍 好棒 <span class="badge" id="badge-${log.id}-great">${greatCount}</span>
                    </button>
                    <button id="btn-react-${log.id}-surprise" class="btn reaction-btn reaction-surprise ${surpriseActive}" onclick="toggleHomeLogReaction('${log.id}', 'surprise')">
                        😮 驚喜 <span class="badge" id="badge-${log.id}-surprise">${surpriseCount}</span>
                    </button>
                </div>
            `;

            // 渲染回覆區塊
            const repliesHtml = log.replies.map((r, index) => {
                const replyDisplay = formatHomeAuthor(r.author);
                const replyAvatar = getRoleVisuals(replyDisplay).avatar;
                const canDeleteReply = currentUser && (r.author.includes(currentUser.name) || r.author.includes(currentUser.username) || (currentUser.role === 'teacher' && r.author.includes('教師')));
                const deleteReplyBtn = canDeleteReply ? `<button class="btn btn-link text-danger p-0 ms-3 text-decoration-none" onclick="deleteHomeLogReply('${log.id}', ${index})" title="收回"><i class="fas fa-times"></i></button>` : '';

                return `
                <div class="bg-light p-3 rounded-3 mb-2 ms-4 border-start border-3 border-primary">
                    <div class="d-flex justify-content-between align-items-center mb-1">
                        <span class="fw-bold small text-dark">${replyAvatar} ${replyDisplay}</span>
                        <div class="d-flex align-items-center">
                            <span class="text-muted" style="font-size: 0.75rem;">${new Date(r.timestamp).toLocaleString('zh-TW', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                            ${deleteReplyBtn}
                        </div>
                    </div>
                    <p class="mb-0 small text-secondary" style="white-space: pre-wrap;">${r.text}</p>
                </div>
            `;
            }).join('');

            return `
                <div class="card border-0 shadow-sm rounded-4 mb-4">
                    <div class="card-body p-4">
                        <div class="d-flex justify-content-between align-items-center mb-3 border-bottom pb-2">
                            <h6 class="fw-bold mb-0 text-primary">${authorAvatar} ${authorDisplay}</h6>
                            <div class="d-flex align-items-center">
                                <span class="text-muted small">${dateStr}</span>
                                ${deleteLogBtn}
                            </div>
                        </div>
                        ${tagsHtml}
                        <p class="text-dark mb-3" style="white-space: pre-wrap;">${log.content}</p>
                        ${imageHtml}
                        
                        ${reactionsHtml}
                        
                        <!-- 回覆列表 -->
                        <div class="replies-container mb-3">
                            ${repliesHtml}
                        </div>
                        
                        <!-- 新增回覆輸入框 -->
                        <div class="input-group input-group-sm mt-3">
                            <input type="text" id="reply-input-${log.id}" class="form-control rounded-pill-start bg-light border-0 px-3" placeholder="回饋">
                            <button class="btn btn-primary rounded-pill-end px-3 fw-bold" onclick="submitLogReply('${log.id}')">回覆</button>
                        </div>
                    </div>
                </div>
            `;
        }).join('');
    } catch (err) { feedContainer.innerHTML = '<div class="text-center text-danger py-4">載入失敗。</div>'; }
}

// 3. 觸發微互動按鈕 (即時畫面更新版)
async function toggleHomeLogReaction(logId, type) {
    try {
        // 1. 抓取被點擊的按鈕與數字徽章
        const btn = document.getElementById(`btn-react-${logId}-${type}`);
        const badge = document.getElementById(`badge-${logId}-${type}`);
        
        // 2. 畫面即時變更 (Optimistic UI Update) - 不需要等伺服器回應，直接變更顏色與數字
        if (btn && badge) {
            let count = parseInt(badge.innerText) || 0;
            if (btn.classList.contains('active')) {
                // 原本是啟動狀態，代表使用者要「取消」
                btn.classList.remove('active');
                badge.innerText = count > 0 ? count - 1 : 0;
            } else {
                // 原本未啟動，代表使用者要「按讚」
                btn.classList.add('active');
                badge.innerText = count + 1;
            }
        }

        // 3. 背景默默送出 API 更新資料庫 (不重整畫面)
        await apiRequest(`${API_URL}/api/home_logs/${logId}/reaction`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ type })
        });
        
    } catch (err) {
        console.error("互動更新失敗", err);
    }
}

// 發送回覆
async function submitLogReply(logId) {
    const inputEl = document.getElementById(`reply-input-${logId}`);
    const replyText = inputEl.value.trim();
    if (!replyText) return;

    try {
        inputEl.disabled = true;
        const res = await apiRequest(`${API_URL}/api/home_logs/reply`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ logId, replyText })
        });
        
        if (res.ok) {
            loadHomeLogs(); // 重新載入以顯示最新回覆
        }
    } catch (err) {
        Swal.fire({ icon: 'error', title: '回覆失敗' });
        inputEl.disabled = false;
    }
}

// 刪除居家表現紀錄
window.deleteHomeLog = async function(id) {
    const result = await Swal.fire({
        title: '確定要刪除這筆紀錄嗎？',
        text: "刪除後，所有的回饋與留言也會一併消失喔！",
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#d33',
        cancelButtonColor: '#3085d6',
        confirmButtonText: '是的，刪除',
        cancelButtonText: '取消'
    });

    if (result.isConfirmed) {
        try {
            const res = await apiRequest(`${API_URL}/api/home_logs/${id}`, { method: 'DELETE' });
            if (res.ok) {
                Swal.fire({ icon: 'success', title: '已刪除', timer: 1500, showConfirmButton: false });
                loadHomeLogs();
            } else throw new Error('刪除失敗');
        } catch (err) { Swal.fire('錯誤', err.message, 'error'); }
    }
};

// 刪除居家表現單筆回覆
window.deleteHomeLogReply = async function(logId, replyIndex) {
    const result = await Swal.fire({
        title: '確定要收回您的回饋嗎？',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#d33',
        cancelButtonColor: '#3085d6',
        confirmButtonText: '是的，收回',
        cancelButtonText: '取消'
    });

    if (result.isConfirmed) {
        try {
            // 先取得最新的貼文資料
            const resLog = await apiRequest(`${API_URL}/api/home_logs`);
            const jsonLog = await resLog.json();
            const log = jsonLog.data.find(l => l.id === logId);
            if (!log) return;

            // 從陣列中剔除該筆回覆
            let replies = log.replies || [];
            replies.splice(replyIndex, 1);

            // 送出更新
            const res = await apiRequest(`${API_URL}/api/home_logs/${logId}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ replies: JSON.stringify(replies) })
            });

            if (res.ok) {
                Swal.fire({ icon: 'success', title: '回饋已收回', timer: 1500, showConfirmButton: false });
                loadHomeLogs();
            } else throw new Error('刪除失敗');
        } catch (err) { Swal.fire('錯誤', err.message, 'error'); }
    }
};

// 發送回覆
async function submitLogReply(logId) {
    const inputEl = document.getElementById(`reply-input-${logId}`);
    const replyText = inputEl.value.trim();
    if (!replyText) return;

    try {
        inputEl.disabled = true;
        const res = await apiRequest(`${API_URL}/api/home_logs/reply`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ logId, replyText })
        });
        
        if (res.ok) {
            loadHomeLogs(); // 重新載入以顯示最新回覆
        }
    } catch (err) {
        Swal.fire({ icon: 'error', title: '回覆失敗' });
        inputEl.disabled = false;
    }
}
// ==========================================
// 🎯 IEP 執行目標與策略邏輯
// ==========================================

function openIepGoalModal() {
    document.getElementById('iepGoalForm').reset();
    new bootstrap.Modal(document.getElementById('iepGoalModal')).show();
}

async function submitIepGoal() {
    const title = document.getElementById('goal-title-input').value.trim();
    if (!title) return Swal.fire('提示', '請填寫目標名稱', 'warning');

    try {
        const res = await apiRequest(`${API_URL}/api/iep_goals`, {
            method: 'POST',
            body: JSON.stringify({ title })
        });
        if (res.ok) {
            bootstrap.Modal.getInstance(document.getElementById('iepGoalModal')).hide();
            Swal.fire({ icon: 'success', title: '新增成功', timer: 1500, showConfirmButton: false });
            loadIepGoals();
        } else throw new Error('新增失敗');
    } catch (e) {
        Swal.fire('錯誤', '無法新增目標', 'error');
    }
}

// 狀態標籤色彩小幫手
function getGoalStatusStyle(status) {
    if (status === '已達成') return { bg: '#D1FAE5', text: '#059669', border: '#A7F3D0' };
    if (status === '練習中') return { bg: '#FEF3C7', text: '#D97706', border: '#FDE68A' };
    return { bg: '#F1F5F9', text: '#475569', border: '#E2E8F0' }; // 未開始
}

// 重新載入目標與策略 (升級為：折疊式面板 + 雙向動態追蹤時間軸)
// 重新載入目標與策略 (修改標籤名稱，並關閉家長輸入權限)
async function loadIepGoals() {
    const list = document.getElementById('iep-goal-list');
    if (!list) return;
    list.innerHTML = '<div class="text-center text-secondary py-3"><i class="fas fa-spinner fa-spin"></i> 載入中...</div>';

    try {
        const res = await apiRequest(`${API_URL}/api/iep_goals`);
        const json = await res.json();
        
        if (!json.data || json.data.length === 0) {
            list.innerHTML = `<div class="text-center text-muted py-4 bg-white rounded-4 border"><p class="mb-0">尚未建立 IEP 執行目標，請由教師新增。</p></div>`;
            return;
        }

        list.innerHTML = json.data.map(goal => {
            // 1. 刪除按鈕 (限教師)
            const canDeleteGoal = currentUser && currentUser.role === 'teacher';
            const goalDeleteBtn = canDeleteGoal ? 
                `<button class="btn btn-link text-danger p-0 ms-3 text-decoration-none" onclick="deleteIepGoal('${goal.id}')" title="刪除此目標"><i class="fas fa-trash-alt"></i></button>` : '';

            // 2. 狀態標籤 (下拉選單或純標籤)
            const currentStatus = goal.status || '未開始';
            const sStyle = getGoalStatusStyle(currentStatus);
            let statusHtml = '';
            
            if (currentUser && currentUser.role === 'teacher') {
                statusHtml = `
                    <select class="form-select form-select-sm fw-bold rounded-pill shadow-sm" 
                            style="width: 110px; background-color: ${sStyle.bg}; color: ${sStyle.text}; border: 1px solid ${sStyle.border}; cursor: pointer;"
                            onchange="updateIepGoalStatus('${goal.id}', this.value)"
                            onclick="event.stopPropagation();">
                        <option value="未開始" ${currentStatus === '未開始' ? 'selected' : ''}>未開始</option>
                        <option value="練習中" ${currentStatus === '練習中' ? 'selected' : ''}>練習中</option>
                        <option value="已達成" ${currentStatus === '已達成' ? 'selected' : ''}>已達成</option>
                    </select>
                `;
            } else {
                statusHtml = `<span class="badge rounded-pill px-3 py-2 shadow-sm" style="background-color: ${sStyle.bg}; color: ${sStyle.text}; border: 1px solid ${sStyle.border}; font-size: 0.85rem;">${currentStatus}</span>`;
            }

            // 3. 動態時間軸內容 (區分進度分享 vs 回饋建議)
            const strategiesCount = goal.strategies ? goal.strategies.length : 0;
            const strategiesHtml = goal.strategies.map(st => {
                const authorName = st.author.split(' | ')[0];
                const authorRole = st.author.split(' | ')[1] || '';
                
                let threadClass = '';
                let iconHtml = '';
                
                // 🟢 精準分類與命名
                if (authorRole.includes('教師') || authorName.includes('老師')) {
                    threadClass = 'iep-thread-teacher';
                    iconHtml = '<i class="fas fa-chart-line text-primary me-1"></i><span class="text-primary fw-bold small me-2">[進度分享]</span>';
                } else if (authorRole.includes('治療師')) {
                    threadClass = 'iep-thread-therapist';
                    iconHtml = '<i class="fas fa-lightbulb text-success me-1"></i><span class="text-success fw-bold small me-2">[回饋建議]</span>';
                } else {
                    // 相容舊測試資料，標示為家長留言
                    threadClass = 'iep-thread-parent';
                    iconHtml = '<i class="fas fa-comment-dots text-warning me-1"></i><span class="text-warning fw-bold small me-2">[家長留言]</span>';
                }
                
                const authorVis = getRoleVisuals(st.author).avatar;
                
                // 刪除權限：本人或教師可刪除
                const canDeleteSt = currentUser && (currentUser.role === 'teacher' || currentUser.name === authorName || currentUser.username === authorName);
                const stDeleteBtn = canDeleteSt ? 
                    `<button class="btn btn-link text-danger p-0 border-0 ms-3 text-decoration-none" onclick="deleteIepStrategy('${goal.id}', '${st.id}')" title="刪除此紀錄"><i class="fas fa-times"></i></button>` : '';

                return `
                <div class="iep-thread-card ${threadClass}">
                    <div class="d-flex justify-content-between align-items-center mb-2 pb-2 border-bottom border-light">
                        <div class="d-flex align-items-center">
                            ${iconHtml}
                            <span class="fw-bold small text-dark me-2">${authorVis} ${authorName}</span>
                        </div>
                        <div class="d-flex align-items-center">
                            <span class="text-muted" style="font-size: 0.75rem;">${new Date(st.timestamp).toLocaleString('zh-TW', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
                            ${stDeleteBtn}
                        </div>
                    </div>
                    <p class="mb-0 text-dark" style="line-height: 1.6; font-size: 0.95rem; white-space: pre-wrap;">${st.text}</p>
                </div>
                `;
            }).join('');

            // 4. 智慧型輸入框 (🟢 加入權限防呆：家長不顯示輸入框)
            let inputBoxHtml = '';
            if (currentUser && (currentUser.role === 'teacher' || currentUser.role === 'therapist')) {
                const isUserTeacher = currentUser.role === 'teacher';
                const inputPlaceholder = isUserTeacher ? "填寫目前進度與達成率 (例如：目前已能獨立完成 2 項指令，達成率約 50%)..." : "依據目前進度，給予後續引導策略或方向建議";
                const btnText = isUserTeacher ? "進度分享" : "回饋建議";
                const btnClass = isUserTeacher ? "btn-primary" : "btn-success";

                inputBoxHtml = `
                <div class="input-group mt-3 shadow-sm rounded-pill overflow-hidden border">
                    <input type="text" id="strategy-input-${goal.id}" class="form-control border-0 px-4 py-2 bg-white" placeholder="${inputPlaceholder}">
                    <button class="btn ${btnClass} px-4 fw-bold" onclick="submitIepStrategy('${goal.id}')">${btnText}</button>
                </div>
                `;
            } else {
                // 家長視角：隱藏輸入框，改為貼心提示字眼
                inputBoxHtml = `
                <div class="text-center mt-3 p-2 bg-white rounded-pill border shadow-sm">
                    <span class="text-muted small"><i class="fas fa-info-circle me-1"></i> IEP 目標進度與建議由專業團隊更新。</span>
                </div>
                `;
            }

            // 5. 組合：折疊面板卡片
            return `
            <div class="card border-0 shadow-sm rounded-4 overflow-hidden mb-3">
                
                <!-- 標題區 (點擊展開/收合) -->
                <div class="card-header bg-white border-bottom-0 p-3 iep-goal-header d-flex flex-column flex-md-row justify-content-between align-items-md-center">
                    
                    <div class="d-flex align-items-center flex-grow-1 cursor-pointer" data-bs-toggle="collapse" data-bs-target="#collapse-${goal.id}" aria-expanded="false" style="cursor: pointer;">
                        <i class="fas fa-chevron-down text-muted me-3 iep-toggle-icon"></i>
                        <h6 class="fw-bold text-dark mb-0 d-flex align-items-center">
                            <i class="fas fa-star text-warning me-2"></i>${goal.goal_title}
                        </h6>
                        <span class="badge bg-light text-secondary border ms-3 rounded-pill fw-normal">${strategiesCount} 則動態</span>
                    </div>

                    <!-- 操作與狀態區 (點擊不觸發折疊) -->
                    <div class="ms-md-auto d-flex align-items-center mt-3 mt-md-0 ps-md-3">
                        <span class="text-muted small me-3 d-none d-md-inline">${goal.date}</span>
                        ${statusHtml}
                        ${goalDeleteBtn}
                    </div>
                </div>

                <!-- 折疊內容區 (預設隱藏) -->
                <div id="collapse-${goal.id}" class="collapse">
                    <div class="card-body p-4 bg-light border-top">
                        
                        <!-- 動態時間軸 -->
                        <div class="mb-3">
                            ${strategiesHtml ? strategiesHtml : '<div class="text-center text-muted py-4 small"><i class="fas fa-seedling fa-2x mb-2" style="color: #cbd5e1;"></i><br>尚無進度與建議，開始追蹤吧！</div>'}
                        </div>
                        
                        <!-- 智慧型輸入框 / 家長提示區 -->
                        ${inputBoxHtml}
                        
                    </div>
                </div>
            </div>
            `;
        }).join('');
    } catch (e) {
        list.innerHTML = '<div class="text-center text-danger py-3">載入失敗</div>';
    }
}

// 傳送更新狀態的 API
window.updateIepGoalStatus = async function(goalId, newStatus) {
    try {
        const res = await fetch(`${API_URL}/api/iep_goals/${goalId}/status`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
            body: JSON.stringify({ status: newStatus })
        });
        
        if (res.ok) {
            loadIepGoals(); // 重新載入以更新顏色
        } else {
            throw new Error('狀態更新失敗');
        }
    } catch (err) {
        Swal.fire({ icon: 'error', title: '更新失敗', text: '請檢查網路連線' });
    }
};
// 刪除 IEP 大目標
window.deleteIepGoal = async function(goalId) {
    const result = await Swal.fire({
        title: '確定要刪除此目標嗎？',
        text: "刪除後，下方所有的團隊具體作法也會一併消失喔！",
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#d33',
        cancelButtonColor: '#3085d6',
        confirmButtonText: '是的，刪除',
        cancelButtonText: '取消'
    });

    if (result.isConfirmed) {
        try {
            const res = await fetch(`${API_URL}/api/iep_goals/${goalId}`, {
                method: 'DELETE',
                headers: { 'Authorization': `Bearer ${token}` }
            });
            if (res.ok) {
                Swal.fire({ icon: 'success', title: '已刪除', text: '目標已成功移除', timer: 1500, showConfirmButton: false });
                loadIepGoals();
            } else throw new Error('刪除失敗');
        } catch (err) {
            Swal.fire('錯誤', err.message, 'error');
        }
    }
};

// 刪除 IEP 具體作法/建議
window.deleteIepStrategy = async function(goalId, strategyId) {
    const result = await Swal.fire({
        title: '確定要刪除這則建議嗎？',
        icon: 'warning',
        showCancelButton: true,
        confirmButtonColor: '#d33',
        cancelButtonColor: '#3085d6',
        confirmButtonText: '是的，刪除',
        cancelButtonText: '取消'
    });

    if (result.isConfirmed) {
        try {
            const res = await fetch(`${API_URL}/api/iep_goals/${goalId}/strategy/${strategyId}`, {
                method: 'DELETE',
                headers: { 'Authorization': `Bearer ${token}` }
            });
            if (res.ok) {
                Swal.fire({ icon: 'success', title: '已刪除', text: '建議已成功移除', timer: 1500, showConfirmButton: false });
                loadIepGoals();
            } else throw new Error('刪除失敗');
        } catch (err) {
            Swal.fire('錯誤', err.message, 'error');
        }
    }
};

async function submitIepStrategy(goalId) {
    const inputEl = document.getElementById(`strategy-input-${goalId}`);
    const strategyText = inputEl.value.trim();
    if (!strategyText) return;

    try {
        inputEl.disabled = true;
        const res = await apiRequest(`${API_URL}/api/iep_goals/strategy`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ goalId, strategyText })
        });
        
        if (res.ok) {
            loadIepGoals(); // 重新載入顯示最新作法
        }
    } catch (err) {
        Swal.fire({ icon: 'error', title: '新增失敗' });
        inputEl.disabled = false;
    }
}

// 載入首頁的近期動態與即時摘要數字。
async function loadRecentUpdates() {
    const listEl = document.getElementById('recent-updates-list');
    const titleEl = document.getElementById('recent-updates-title');
    if (!listEl || !titleEl) return;

    const setMetric = (valueId, captionId, value, caption) => {
        const valueEl = document.getElementById(valueId);
        const captionEl = document.getElementById(captionId);
        if (valueEl) valueEl.innerText = value;
        if (captionEl) captionEl.innerText = caption;
    };
    const parseDate = value => {
        if (!value) return null;
        const text = String(value).trim();
        const date = new Date(/^\d{4}-\d{2}-\d{2}$/.test(text) ? `${text}T00:00:00` : text);
        return Number.isNaN(date.getTime()) ? null : date;
    };
    const renderUnavailable = caption => {
        setMetric('dashboard-record-count', 'dashboard-record-caption', '—', caption);
        setMetric('dashboard-question-count', 'dashboard-question-caption', '—', caption);
        setMetric('dashboard-next-event-date', 'dashboard-next-event-title', '—', caption);
    };

    try {
        // A 403 from the records endpoint is expected for parent accounts.
        const [recordsRes, homeLogsRes, messagesRes, questionsRes, iepRes, calendarRes] = await Promise.all([
            apiRequest(`${API_URL}/api/records`),
            apiRequest(`${API_URL}/api/home_logs`),
            apiRequest(`${API_URL}/api/messages`),
            apiRequest(`${API_URL}/api/questions`),
            apiRequest(`${API_URL}/api/iep_goals`), // IEP 以目標更新為主
            apiRequest(`${API_URL}/api/calendar`)
        ]);

        const endpoints = [
            { response: recordsRes, key: 'records', fields: ['date', 'timestamp'], type: '治療紀錄', section: 'records', icon: 'fa-file-medical' },
            { response: homeLogsRes, key: 'homeLogs', fields: ['datetime', 'date'], type: '居家表現', section: 'home-log', icon: 'fa-house-heart' },
            { response: messagesRes, key: 'messages', fields: ['timestamp', 'date'], type: '留言板', section: 'messages', icon: 'fa-comments' },
            { response: questionsRes, key: 'questions', fields: ['date', 'timestamp'], type: '提問回覆', section: 'questions', icon: 'fa-circle-question' },
            { response: iepRes, key: 'iep', fields: ['date', 'updated_at'], type: 'IEP 資料', section: 'iep', icon: 'fa-bullseye' },
            { response: calendarRes, key: 'calendar', fields: ['start', 'date'], type: '行事曆', section: 'calendar', icon: 'fa-calendar-days' }
        ];
        const dataByKey = {};
        const updates = [];

        for (const endpoint of endpoints) {
            if (!endpoint.response.ok) {
                dataByKey[endpoint.key] = null;
                continue;
            }
            const json = await endpoint.response.json();
            const items = Array.isArray(json.data) ? json.data : null;
            dataByKey[endpoint.key] = items;
            if (!items || items.length === 0) continue;

            const latest = items
                .map(item => ({
                    date: parseDate(endpoint.fields.map(field => item[field]).find(Boolean)),
                    item
                }))
                .filter(entry => entry.date)
                .sort((a, b) => b.date - a.date)[0];

            if (latest) updates.push({ ...endpoint, date: latest.date });
        }

        const now = new Date();
        const cutoff = new Date(now);
        cutoff.setDate(cutoff.getDate() - 29);
        cutoff.setHours(0, 0, 0, 0);
        if (Array.isArray(dataByKey.records)) {
            const count = dataByKey.records.filter(item => {
                const date = parseDate(item.date || item.timestamp);
                return date && date >= cutoff && date <= now;
            }).length;
            setMetric('dashboard-record-count', 'dashboard-record-caption', String(count), '近 30 日');
        } else {
            setMetric('dashboard-record-count', 'dashboard-record-caption', '—', '目前無法讀取');
        }

        if (Array.isArray(dataByKey.questions)) {
            const pendingCount = dataByKey.questions.filter(item => !String(item.reply || '').trim()).length;
            setMetric('dashboard-question-count', 'dashboard-question-caption', String(pendingCount), '尚未回覆');
        } else {
            setMetric('dashboard-question-count', 'dashboard-question-caption', '—', '目前無法讀取');
        }

        if (Array.isArray(dataByKey.calendar)) {
            const nextEvent = dataByKey.calendar
                .map(item => ({ item, date: parseDate(item.start || item.date) }))
                .filter(entry => entry.date && entry.date >= now)
                .sort((a, b) => a.date - b.date)[0];
            if (nextEvent) {
                setMetric(
                    'dashboard-next-event-date',
                    'dashboard-next-event-title',
                    new Intl.DateTimeFormat('zh-TW', { month: 'numeric', day: 'numeric' }).format(nextEvent.date),
                    nextEvent.item.title || '行事曆活動'
                );
            } else {
                setMetric('dashboard-next-event-date', 'dashboard-next-event-title', '—', '尚無近期行程');
            }
        } else {
            setMetric('dashboard-next-event-date', 'dashboard-next-event-title', '—', '目前無法讀取');
        }

        updates.sort((a, b) => b.date - a.date);
        const top3Updates = updates.slice(0, 3);

        if (top3Updates.length === 0) {
            titleEl.innerText = '0 個功能有更新';
            listEl.innerHTML = '<div class="dashboard-empty-state"><i class="fas fa-inbox"></i><span>目前尚無近期動態</span></div>';
            return;
        }

        titleEl.innerText = `${top3Updates.length} 個功能有更新`;
        listEl.innerHTML = top3Updates.map(u => {
            const m = (u.date.getMonth() + 1).toString().padStart(2, '0');
            const d = u.date.getDate().toString().padStart(2, '0');
            const timestamp = u.date.toISOString();
            return `
                <button type="button" class="dashboard-activity-row" onclick="showSection('${u.section}')">
                    <span class="dashboard-activity-icon"><i class="fas ${u.icon}"></i></span>
                    <span class="dashboard-activity-copy"><strong>${u.type}</strong><small>查看最近資料</small></span>
                    <time datetime="${timestamp}">${m}/${d}</time>
                    <i class="fas fa-chevron-right dashboard-activity-chevron"></i>
                </button>
            `;
        }).join('');
    } catch (error) {
        console.error("載入近期動態失敗:", error);
        renderUnavailable('資料載入失敗');
        titleEl.innerText = '資料載入失敗';
        listEl.innerHTML = '<div class="dashboard-empty-state dashboard-error-state"><i class="fas fa-triangle-exclamation"></i><span>無法載入近期動態，請稍後再試</span></div>';
    }
}

// ==========================================
// 💡 系統操作導覽與 Q&A 發送
// ==========================================
async function submitSupport() {
    const content = document.getElementById('support-content').value.trim();

    if (!content) {
        return Swal.fire({ icon: 'warning', title: '請填寫內容', text: '問題描述不可為空白喔！' });
    }

    try {
        Swal.fire({ title: '傳送中...', allowOutsideClick: false, didOpen: () => Swal.showLoading() });

        const res = await fetch(`${API_URL}/api/system_qa`, {
            method: 'POST',
            headers: { 
                'Content-Type': 'application/json',
                'Authorization': `Bearer ${token}` 
            },
            body: JSON.stringify({ content: content })
        });

        if (res.ok) {
            Swal.fire({
                icon: 'success',
                title: '已成功送出！',
                text: '系統管理團隊已收到您的問題描述。',
                confirmButtonColor: '#3B82F6'
            });
            document.getElementById('support-content').value = '';
            loadSystemQA();
        } else {
            throw new Error('伺服器錯誤');
        }
    } catch (error) {
        Swal.fire('錯誤', '傳送失敗，請檢查網路連線', 'error');
    }
}

// 讀取 Q&A 列表與管理員回覆 (獨立卡片工單設計)
async function loadSystemQA() {
    const list = document.getElementById('support-qna-list');
    if (!list) return;

    try {
        const res = await apiRequest(`${API_URL}/api/system_qa`);
        const json = await res.json();

        if (!json.data || json.data.length === 0) {
            list.innerHTML = '<div class="text-center small py-3" style="color:#768390;">尚無提問紀錄</div>';
            return;
        }

        const sortedQA = json.data.sort((a, b) => new Date(b.datetime) - new Date(a.datetime));

        list.innerHTML = sortedQA.map(qa => {
            const hasReply = qa.reply && qa.reply.trim() !== '';
            const dateStr = new Date(qa.datetime).toLocaleString('zh-TW', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
            const authorRole = qa.author.split(' | ')[1] || '老師';
            const authorName = qa.author.split(' | ')[0];
            
            // 右上角的狀態標籤
            const statusTag = hasReply 
                ? `<span class="qna-status-badge badge-replied"><i class="fas fa-check-circle me-1"></i>已回覆</span>`
                : `<span class="qna-status-badge badge-pending"><i class="fas fa-hourglass-half me-1"></i>等待回覆</span>`;

            // 內嵌的管理員回覆子區塊 (只有已回覆才會渲染)
            const replyBlock = hasReply ? `
                <div class="admin-reply-box">
                    <div class="reply-header"><i class="fas fa-user-shield"></i> 管理員回覆</div>
                    <div class="reply-text">${qa.reply}</div>
                </div>
            ` : '';

            // 組合為一張完整的提問工單卡片
            return `
                <div class="qna-record-card">
                    <div class="qna-header">
                        <div class="qna-author">
                            <i class="fas fa-user-circle"></i> 
                            ${authorName} <span style="font-weight:normal; color:#768390;">(${authorRole})</span>
                        </div>
                        ${statusTag}
                    </div>
                    <div class="qna-content-text">${qa.content}</div>
                    <div class="qna-time text-end">${dateStr}</div>
                    
                    <!-- 管理員回覆框會緊接著包覆在問題下方 -->
                    ${replyBlock}
                </div>
            `;
        }).join('');
    } catch (err) {
        list.innerHTML = '<div class="text-danger small py-3 text-center">載入失敗</div>';
    }
}