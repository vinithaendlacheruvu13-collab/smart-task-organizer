const state = {
    tasks: [],
    events: [],
    suggestions: [],
    currentView: "dashboard",
    calendarView: "week",
    calendarDate: new Date(),
    pendingChange: null,
};

const elements = {
    editor: document.querySelector("#editorDialog"),
    editorForm: document.querySelector("#editorForm"),
    editorFields: document.querySelector("#editorFields"),
    confirm: document.querySelector("#confirmDialog"),
    preview: document.querySelector("#changePreview"),
};

const today = dateKey(new Date());

async function request(path, options = {}) {
    const response = await fetch(path, {
        ...options,
        headers: { "Content-Type": "application/json", ...options.headers },
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(payload.error || "Something went wrong.");
    return payload;
}

function dateKey(date) {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
}

function parseDate(value) {
    return new Date(`${value}T12:00:00`);
}

function formatDate(value, options = { month: "short", day: "numeric" }) {
    if (!value) return "No due date";
    return parseDate(value).toLocaleDateString(undefined, options);
}

function escapeHtml(value = "") {
    return String(value).replace(/[&<>"']/g, (character) => ({
        "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
    })[character]);
}

function priorityForDeadline(dueDate) {
    if (!dueDate) return "low";
    const days = Math.ceil((parseDate(dueDate) - parseDate(today)) / 86400000);
    if (days < 0 || days <= 2) return "high";
    if (days <= 7) return "medium";
    return "low";
}

function isOverdue(task) {
    return task.status !== "completed" && task.due_date && task.due_date < today;
}

function sortedTasks(tasks) {
    const priorityRank = { high: 0, medium: 1, low: 2 };
    return [...tasks].sort((first, second) => {
        const firstDate = first.due_date || "9999-12-31";
        const secondDate = second.due_date || "9999-12-31";
        return firstDate.localeCompare(secondDate) || priorityRank[first.priority] - priorityRank[second.priority];
    });
}

function setHeaderDates() {
    const formatted = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
    document.querySelector("#sidebarDate").textContent = formatted;
    document.querySelector("#topbarDate").textContent = formatted;
    document.querySelector("#welcomeDate").textContent = new Date().toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }).toUpperCase();
}

async function loadData() {
    try {
        const [tasks, events, suggestions] = await Promise.all([
            request("/api/tasks"), request("/api/events"), request("/api/suggestions"),
        ]);
        state.tasks = tasks;
        state.events = events;
        state.suggestions = suggestions;
        renderAll();
    } catch (error) {
        showToast(error.message, "error");
    }
}

function renderAll() {
    renderDashboard();
    renderTasks();
    renderCalendar();
    document.querySelector("#navTaskCount").textContent = state.tasks.filter((task) => task.status !== "completed").length;
}

function renderDashboard() {
    const completed = state.tasks.filter((task) => task.status === "completed").length;
    const pending = state.tasks.length - completed;
    const overdue = state.tasks.filter(isOverdue).length;
    const percent = state.tasks.length ? Math.round((completed / state.tasks.length) * 100) : 0;
    document.querySelector("#statTotal").textContent = state.tasks.length;
    document.querySelector("#statCompleted").textContent = completed;
    document.querySelector("#statPending").textContent = pending;
    document.querySelector("#statOverdue").textContent = overdue;
    document.querySelector("#completionText").textContent = `${percent}% complete`;
    document.querySelector("#completionBar").style.width = `${percent}%`;

    const focusTasks = sortedTasks(state.tasks.filter((task) => task.status !== "completed")).slice(0, 4);
    const focusList = document.querySelector("#focusList");
    focusList.innerHTML = focusTasks.length ? focusTasks.map((task) => taskMarkup(task, true)).join("") : emptyMarkup("No tasks to focus on", "Add a task when something needs your attention.");

    const todayEvents = state.events.filter((event) => event.event_date === today).sort((a, b) => a.start_time.localeCompare(b.start_time));
    const schedule = document.querySelector("#todaySchedule");
    schedule.innerHTML = todayEvents.length ? todayEvents.map((event) => `
        <article class="schedule-item"><span class="schedule-time">${escapeHtml(formatTime(event.start_time))}</span><span class="schedule-line"></span><div class="schedule-details"><strong>${escapeHtml(event.title)}</strong><small>${escapeHtml(event.start_time)} – ${escapeHtml(event.end_time)}</small></div><button class="mini-action" data-action="edit-event" data-id="${event.id}" aria-label="Edit ${escapeHtml(event.title)}" title="Edit event">↗</button><button class="mini-action mini-delete" data-action="delete-event" data-id="${event.id}" aria-label="Delete ${escapeHtml(event.title)}" title="Delete event">×</button></article>
    `).join("") : `<div class="schedule-empty"><span class="empty-calendar-icon">◷</span><p>A little breathing room today.</p><button class="text-button" data-action="new-event">Add an event <span>→</span></button></div>`;

    const upcoming = state.events.filter((event) => event.event_date > today).sort((a, b) => `${a.event_date}${a.start_time}`.localeCompare(`${b.event_date}${b.start_time}`)).slice(0, 4);
    document.querySelector("#upcomingEvents").innerHTML = upcoming.length ? upcoming.map((event) => `
        <article class="schedule-item upcoming-item"><span class="upcoming-date">${escapeHtml(formatDate(event.event_date, { month: "short", day: "numeric" }))}</span><span class="schedule-line"></span><div class="schedule-details"><strong>${escapeHtml(event.title)}</strong><small>${escapeHtml(formatTime(event.start_time))} – ${escapeHtml(formatTime(event.end_time))}</small></div><button class="mini-action" data-action="edit-event" data-id="${event.id}" aria-label="Edit ${escapeHtml(event.title)}" title="Edit event">↗</button><button class="mini-action mini-delete" data-action="delete-event" data-id="${event.id}" aria-label="Delete ${escapeHtml(event.title)}" title="Delete event">×</button></article>
    `).join("") : `<div class="schedule-empty upcoming-empty"><span class="empty-calendar-icon">↗</span><p>No future events scheduled.</p><button class="text-button" data-view="calendar">Make a little room <span>→</span></button></div>`;

    const suggestions = document.querySelector("#suggestionList");
    document.querySelector("#suggestionsSection").hidden = !state.suggestions.length;
    suggestions.innerHTML = state.suggestions.map((suggestion) => `
        <article class="suggestion-item"><div class="suggestion-time"><span>${escapeHtml(formatDate(suggestion.event_date, { weekday: "short", month: "short", day: "numeric" }))}</span><strong>${escapeHtml(formatTime(suggestion.start_time))}</strong></div><div class="suggestion-copy"><strong>${escapeHtml(suggestion.task_title)}</strong><span>Suggested focus block · 60 minutes</span></div><button class="button button-light button-small" data-action="accept-suggestion" data-id="${suggestion.task_id}">Review slot <span>→</span></button><button class="suggestion-dismiss" data-action="dismiss-suggestion" data-id="${suggestion.task_id}" aria-label="Dismiss suggestion" title="Dismiss suggestion">×</button></article>
    `).join("");
}

function renderTasks() {
    const query = document.querySelector("#taskSearch").value.trim().toLowerCase();
    const status = document.querySelector("#statusFilter").value;
    const priority = document.querySelector("#priorityFilter").value;
    const tasks = sortedTasks(state.tasks).filter((task) => {
        const matchesText = !query || `${task.title} ${task.description}`.toLowerCase().includes(query);
        const matchesStatus = status === "all" || (status === "overdue" ? isOverdue(task) : task.status === status);
        return matchesText && matchesStatus && (priority === "all" || task.priority === priority);
    });
    const list = document.querySelector("#allTaskList");
    list.innerHTML = tasks.length ? tasks.map((task) => taskMarkup(task, false)).join("") : emptyMarkup("No matching tasks", "Try a different filter, or add a new task.");
}

function taskMarkup(task, compact) {
    const completed = task.status === "completed";
    const dueLabel = isOverdue(task) ? "Past due" : task.due_date ? `Due ${formatDate(task.due_date)}` : "No due date";
    return `
        <article class="task-row ${completed ? "is-completed" : ""} ${compact ? "task-row-compact" : ""}">
            <button class="task-check ${completed ? "is-checked" : ""}" data-action="toggle-task" data-id="${task.id}" aria-label="Mark ${escapeHtml(task.title)} ${completed ? "in progress" : "complete"}" title="${completed ? "Mark in progress" : "Mark complete"}">${completed ? "✓" : ""}</button>
            <div class="task-main"><div class="task-title-line"><h3>${escapeHtml(task.title)}</h3>${isOverdue(task) ? '<span class="overdue-label">PAST DUE</span>' : ""}</div>${!compact && task.description ? `<p>${escapeHtml(task.description)}</p>` : ""}<div class="task-meta"><span class="priority-tag priority-${escapeHtml(task.priority)}"><i></i>${escapeHtml(capitalize(task.priority))}</span><span class="task-due">${escapeHtml(dueLabel)}</span>${compact && task.description ? `<span class="task-description-short">${escapeHtml(task.description)}</span>` : ""}</div></div>
            <div class="task-actions"><button class="mini-action" data-action="edit-task" data-id="${task.id}" aria-label="Edit ${escapeHtml(task.title)}" title="Edit task">↗</button><button class="mini-action mini-delete" data-action="delete-task" data-id="${task.id}" aria-label="Delete ${escapeHtml(task.title)}" title="Delete task">×</button></div>
        </article>`;
}

function formatTime(value) {
    if (!value) return "";
    const [hours, minutes] = value.split(":").map(Number);
    return new Date(2000, 0, 1, hours, minutes).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function capitalize(value) { return value.charAt(0).toUpperCase() + value.slice(1); }

function emptyMarkup(title, copy) {
    return `<div class="empty-state"><span class="empty-mark">✳</span><h3>${escapeHtml(title)}</h3><p>${escapeHtml(copy)}</p></div>`;
}

function renderCalendar() {
    const year = state.calendarDate.getFullYear();
    const month = state.calendarDate.getMonth();
    const selectedKey = dateKey(state.calendarDate);
    const title = state.calendarView === "day"
        ? state.calendarDate.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" })
        : state.calendarView === "week"
            ? weekLabel(state.calendarDate)
            : state.calendarDate.toLocaleDateString(undefined, { month: "long", year: "numeric" });
    document.querySelector("#calendarTitle").textContent = title;
    document.querySelectorAll("[data-calendar-view]").forEach((button) => button.classList.toggle("is-selected", button.dataset.calendarView === state.calendarView));
    const surface = document.querySelector("#calendarSurface");
    if (state.calendarView === "day") surface.innerHTML = renderDay(selectedKey);
    else if (state.calendarView === "week") surface.innerHTML = renderWeek(state.calendarDate);
    else surface.innerHTML = renderMonth(year, month);
}

function weekStart(date) {
    const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
    start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
    return start;
}

function weekLabel(date) {
    const start = weekStart(date);
    const end = new Date(start);
    end.setDate(start.getDate() + 6);
    const sameMonth = start.getMonth() === end.getMonth();
    return sameMonth
        ? `${start.toLocaleDateString(undefined, { month: "long" })} ${start.getDate()} – ${end.getDate()}, ${end.getFullYear()}`
        : `${start.toLocaleDateString(undefined, { month: "short", day: "numeric" })} – ${end.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}`;
}

function eventsFor(date) {
    return state.events.filter((event) => event.event_date === date).sort((a, b) => a.start_time.localeCompare(b.start_time));
}

function renderDay(date) {
    const events = eventsFor(date);
    const hours = Array.from({ length: 13 }, (_, index) => index + 7);
    return `<div class="day-view">${hours.map((hour) => {
        const matching = events.filter((event) => Number(event.start_time.slice(0, 2)) === hour);
        return `<div class="hour-row"><span class="hour-label">${formatTime(`${String(hour).padStart(2, "0")}:00`)}</span><div class="hour-content">${matching.map(calendarEventMarkup).join("")}</div></div>`;
    }).join("")}${events.some((event) => Number(event.start_time.slice(0, 2)) < 7 || Number(event.start_time.slice(0, 2)) > 19) ? `<div class="outside-hours">${events.filter((event) => Number(event.start_time.slice(0, 2)) < 7 || Number(event.start_time.slice(0, 2)) > 19).map(calendarEventMarkup).join("")}</div>` : ""}</div>`;
}

function renderWeek(date) {
    const start = weekStart(date);
    const days = Array.from({ length: 7 }, (_, index) => {
        const day = new Date(start);
        day.setDate(start.getDate() + index);
        const key = dateKey(day);
        return `<article class="week-day ${key === today ? "is-today" : ""} ${key === dateKey(date) ? "is-selected-day" : ""}"><button class="week-day-heading" data-action="select-date" data-date="${key}"><span>${day.toLocaleDateString(undefined, { weekday: "short" })}</span><strong>${day.getDate()}</strong></button><div class="week-day-events">${eventsFor(key).map(calendarEventMarkup).join("") || `<button class="calendar-add-inline" data-action="new-event" data-date="${key}" aria-label="Add event on ${key}">+</button>`}</div></article>`;
    });
    return `<div class="week-grid">${days.join("")}</div>`;
}

function renderMonth(year, month) {
    const first = new Date(year, month, 1);
    const offset = (first.getDay() + 6) % 7;
    const start = new Date(year, month, 1 - offset);
    const days = Array.from({ length: 42 }, (_, index) => {
        const day = new Date(start);
        day.setDate(start.getDate() + index);
        const key = dateKey(day);
        return `<article class="month-day ${day.getMonth() !== month ? "is-outside-month" : ""} ${key === today ? "is-today" : ""}"><button class="month-day-number" data-action="select-date" data-date="${key}">${day.getDate()}</button><div class="month-day-events">${eventsFor(key).slice(0, 3).map((event) => `<button class="month-event" data-action="edit-event" data-id="${event.id}" title="${escapeHtml(event.title)} · ${escapeHtml(formatTime(event.start_time))}"><span></span>${escapeHtml(event.title)}</button>`).join("")}${eventsFor(key).length > 3 ? `<span class="more-events">+${eventsFor(key).length - 3} more</span>` : ""}</div></article>`;
    });
    return `<div class="month-grid"><div class="weekday-row">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((day) => `<span>${day}</span>`).join("")}</div><div class="month-days">${days.join("")}</div></div>`;
}

function calendarEventMarkup(event) {
    return `<article class="calendar-event"><div><strong>${escapeHtml(event.title)}</strong><span>${escapeHtml(formatTime(event.start_time))} – ${escapeHtml(formatTime(event.end_time))}</span></div><button data-action="edit-event" data-id="${event.id}" aria-label="Edit ${escapeHtml(event.title)}" title="Edit event">↗</button></article>`;
}

function openEditor(kind, item = null, defaults = {}) {
    const editing = Boolean(item);
    const isTask = kind === "task";
    const title = item?.title || defaults.title || "";
    document.querySelector("#editorEyebrow").textContent = editing ? `EDIT ${kind.toUpperCase()}` : `NEW ${kind.toUpperCase()}`;
    document.querySelector("#editorTitle").textContent = `${editing ? "Edit" : "Add"} ${kind}`;
    elements.editorForm.dataset.kind = kind;
    elements.editorForm.dataset.id = item?.id || "";
    const deleteButton = document.querySelector("#deleteFromEditor");
    deleteButton.hidden = !editing;
    deleteButton.textContent = `Delete ${kind}`;
    elements.editorFields.innerHTML = isTask ? `
        <label class="field-label">Task title<input name="title" maxlength="120" required value="${escapeHtml(title)}" placeholder="e.g. Prepare project brief"></label>
        <label class="field-label">Description <span class="optional">OPTIONAL</span><textarea name="description" maxlength="1000" rows="3" placeholder="A few details to help future-you">${escapeHtml(item?.description || "")}</textarea></label>
        <div class="form-row"><label class="field-label">Due date<input name="due_date" type="date" value="${escapeHtml(item?.due_date || "")}"></label><label class="field-label">Priority<select name="priority"><option value="high" ${item?.priority === "high" ? "selected" : ""}>High</option><option value="medium" ${item?.priority === "medium" ? "selected" : ""}>Medium</option><option value="low" ${!item || item?.priority === "low" ? "selected" : ""}>Low</option></select></label></div>
        <p class="smart-hint" id="priorityHint"><span>✳</span> Suggested priority: <strong>${capitalize(priorityForDeadline(item?.due_date || ""))}</strong> based on the deadline. You choose what to save.</p>
    ` : `
        <label class="field-label">Event title<input name="title" maxlength="120" required value="${escapeHtml(title)}" placeholder="e.g. Design review"></label>
        <div class="form-row"><label class="field-label">Date<input name="event_date" type="date" required value="${escapeHtml(item?.event_date || defaults.event_date || today)}"></label><span></span></div>
        <div class="form-row"><label class="field-label">Starts<input name="start_time" type="time" required value="${escapeHtml(item?.start_time || defaults.start_time || "09:00")}"></label><label class="field-label">Ends<input name="end_time" type="time" required value="${escapeHtml(item?.end_time || defaults.end_time || "10:00")}"></label></div>
        <label class="field-label">Description <span class="optional">OPTIONAL</span><textarea name="description" maxlength="1000" rows="3" placeholder="Add context or an agenda">${escapeHtml(item?.description || defaults.description || "")}</textarea></label>
    `;
    if (isTask) {
        elements.editorFields.querySelector('[name="due_date"]').addEventListener("input", (event) => {
            const priority = priorityForDeadline(event.target.value);
            document.querySelector("#priorityHint").innerHTML = `<span>✳</span> Suggested priority: <strong>${capitalize(priority)}</strong> based on the deadline. You choose what to save.`;
        });
    }
    elements.editor.showModal();
    elements.editor.querySelector('input[name="title"]').focus();
}

function showPreview(change) {
    state.pendingChange = change;
    const { operation, kind, before, after } = change;
    const deleting = operation === "delete";
    const fields = kind === "task"
        ? [["Title", "title"], ["Description", "description"], ["Due date", "due_date"], ["Priority", "priority"], ["Status", "status"]]
        : [["Title", "title"], ["Description", "description"], ["Date", "event_date"], ["Start", "start_time"], ["End", "end_time"]];
    const values = deleting ? before : after;
    const changedFields = fields.filter(([, key]) => deleting || before?.[key] !== after?.[key]);
    elements.preview.innerHTML = deleting
        ? `<div class="preview-delete"><span>!</span><p>This ${kind} will be permanently removed from your planner.</p></div>${changedFields.map(([label, key]) => `<div class="preview-line"><span>${label}</span><strong>${escapeHtml(displayValue(key, before?.[key]))}</strong></div>`).join("")}`
        : changedFields.map(([label, key]) => `<div class="preview-line"><span>${label}</span>${operation === "edit" && before?.[key] !== after?.[key] ? `<div class="preview-diff"><del>${escapeHtml(displayValue(key, before?.[key]))}</del><span>→</span><strong>${escapeHtml(displayValue(key, after?.[key]))}</strong></div>` : `<strong>${escapeHtml(displayValue(key, values?.[key]))}</strong>`}</div>`).join("");
    document.querySelector("#confirmTitle").textContent = deleting ? `Delete this ${kind}?` : operation === "create" ? `Add this ${kind}?` : `Confirm ${kind} changes?`;
    document.querySelector("#confirmIntro").textContent = deleting ? "Please review what will be removed:" : "Review the proposed changes before they are saved:";
    document.querySelector("#confirmChange").textContent = deleting ? `Delete ${kind}` : operation === "create" ? `Confirm ${kind}` : "Confirm changes";
    elements.confirm.showModal();
}

function displayValue(key, value) {
    if (!value) return "Not set";
    if (key === "priority" || key === "status") return capitalize(value);
    if (key === "due_date" || key === "event_date") return formatDate(value, { weekday: "short", month: "short", day: "numeric", year: "numeric" });
    if (key.includes("time")) return formatTime(value);
    return value;
}

function stageFormChange() {
    const formData = new FormData(elements.editorForm);
    const kind = elements.editorForm.dataset.kind;
    const id = elements.editorForm.dataset.id;
    const existing = id ? state[`${kind}s`].find((item) => item.id === Number(id)) : null;
    const after = Object.fromEntries(formData.entries());
    if (existing?.status) after.status = existing.status;
    elements.editor.close();
    showPreview({ operation: existing ? "edit" : "create", kind, id: existing?.id, before: existing, after });
}

async function applyConfirmedChange() {
    const change = state.pendingChange;
    if (!change) return;
    const { operation, kind, id, after } = change;
    const resource = kind === "task" ? "tasks" : "events";
    const path = `/api/${resource}${id ? `/${id}` : ""}`;
    const method = operation === "create" ? "POST" : operation === "delete" ? "DELETE" : "PUT";
    elements.confirm.close();
    state.pendingChange = null;
    try {
        await request(path, {
            method,
            headers: { "X-Change-Confirmed": "true" },
            ...(method !== "DELETE" ? { body: JSON.stringify(after) } : {}),
        });
        await loadData();
        showToast(operation === "delete" ? `${capitalize(kind)} deleted.` : `${capitalize(kind)} ${operation === "create" ? "added" : "updated"}.`);
    } catch (error) {
        showToast(error.message, "error");
    }
}

function showToast(message, type = "success") {
    const region = document.querySelector("#toastRegion");
    const toast = document.createElement("div");
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    region.append(toast);
    window.setTimeout(() => toast.remove(), 3800);
}

function changeView(view) {
    state.currentView = view;
    document.querySelectorAll(".page-view").forEach((page) => {
        const active = page.dataset.page === view;
        page.hidden = !active;
        page.classList.toggle("is-visible", active);
    });
    document.querySelectorAll(".nav-link").forEach((link) => link.classList.toggle("is-active", link.dataset.view === view));
    document.querySelector("#breadcrumbCurrent").textContent = { dashboard: "Overview", tasks: "My tasks", calendar: "Calendar" }[view];
    window.history.replaceState(null, "", `#${view}`);
    if (view === "calendar") renderCalendar();
}

function moveCalendar(amount) {
    const date = state.calendarDate;
    if (state.calendarView === "day") date.setDate(date.getDate() + amount);
    else if (state.calendarView === "week") date.setDate(date.getDate() + amount * 7);
    else date.setMonth(date.getMonth() + amount);
    renderCalendar();
}

function findTask(id) { return state.tasks.find((task) => task.id === Number(id)); }
function findEvent(id) { return state.events.find((event) => event.id === Number(id)); }

document.addEventListener("click", (event) => {
    const target = event.target.closest("[data-action], [data-view], [data-close-editor], [data-close-confirm]");
    if (!target) return;
    if (target.dataset.view) { changeView(target.dataset.view); return; }
    if (target.hasAttribute("data-close-editor")) { elements.editor.close(); return; }
    if (target.hasAttribute("data-close-confirm")) { elements.confirm.close(); state.pendingChange = null; return; }
    const { action, id } = target.dataset;
    if (action === "new-task") openEditor("task");
    if (action === "new-event") openEditor("event", null, { event_date: target.dataset.date || (state.currentView === "calendar" ? dateKey(state.calendarDate) : today) });
    if (action === "edit-task") openEditor("task", findTask(id));
    if (action === "edit-event") openEditor("event", findEvent(id));
    if (action === "delete-task") showPreview({ operation: "delete", kind: "task", id: Number(id), before: findTask(id) });
    if (action === "delete-event") showPreview({ operation: "delete", kind: "event", id: Number(id), before: findEvent(id) });
    if (action === "toggle-task") {
        const task = findTask(id);
        const after = { ...task, status: task.status === "completed" ? "pending" : "completed" };
        showPreview({ operation: "edit", kind: "task", id: task.id, before: task, after });
    }
    if (action === "accept-suggestion") {
        const suggestion = state.suggestions.find((item) => item.task_id === Number(id));
        if (suggestion) openEditor("event", null, { title: suggestion.task_title, event_date: suggestion.event_date, start_time: suggestion.start_time, end_time: suggestion.end_time, description: `Focus time for: ${suggestion.task_title}` });
    }
    if (action === "dismiss-suggestion") {
        state.suggestions = state.suggestions.filter((item) => item.task_id !== Number(id));
        renderDashboard();
    }
    if (action === "select-date") { state.calendarDate = parseDate(target.dataset.date); state.calendarView = "day"; renderCalendar(); }
});

elements.editorForm.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!elements.editorForm.reportValidity()) return;
    stageFormChange();
});

document.querySelector("#confirmChange").addEventListener("click", applyConfirmedChange);
document.querySelector("#deleteFromEditor").addEventListener("click", () => {
    const kind = elements.editorForm.dataset.kind;
    const id = Number(elements.editorForm.dataset.id);
    const item = kind === "task" ? findTask(id) : findEvent(id);
    elements.editor.close();
    showPreview({ operation: "delete", kind, id, before: item });
});
document.querySelectorAll("[data-calendar-view]").forEach((button) => button.addEventListener("click", () => {
    state.calendarView = button.dataset.calendarView;
    renderCalendar();
}));
document.querySelector("#calendarPrevious").addEventListener("click", () => moveCalendar(-1));
document.querySelector("#calendarNext").addEventListener("click", () => moveCalendar(1));
document.querySelector("#calendarToday").addEventListener("click", () => { state.calendarDate = new Date(); renderCalendar(); });
["#taskSearch", "#statusFilter", "#priorityFilter"].forEach((selector) => document.querySelector(selector).addEventListener("input", renderTasks));
document.querySelectorAll("[data-close-editor], [data-close-confirm]").forEach((button) => button.addEventListener("click", () => {
    if (button.hasAttribute("data-close-confirm")) state.pendingChange = null;
}));

setHeaderDates();
changeView(location.hash.slice(1) || "dashboard");
loadData();
