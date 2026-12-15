import os
import sqlite3
from datetime import date, datetime, time, timedelta
from pathlib import Path

from flask import Flask, current_app, g, jsonify, request, send_from_directory


SCHEMA = """
CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    due_date TEXT,
    priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('high', 'medium', 'low')),
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed')),
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    event_date TEXT NOT NULL,
    start_time TEXT NOT NULL,
    end_time TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CHECK (end_time > start_time)
);

CREATE INDEX IF NOT EXISTS tasks_due_date_idx ON tasks (due_date, status);
CREATE INDEX IF NOT EXISTS events_date_time_idx ON events (event_date, start_time, end_time);
"""


def get_db():
    if "db" not in g:
        g.db = sqlite3.connect(current_app.config["DATABASE"])
        g.db.row_factory = sqlite3.Row
        g.db.execute("PRAGMA foreign_keys = ON")
        g.db.execute("PRAGMA busy_timeout = 5000")
    return g.db


def close_db(_error=None):
    connection = g.pop("db", None)
    if connection is not None:
        connection.close()


def initialize_database(app):
    database_path = Path(app.config["DATABASE"])
    database_path.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(database_path)
    try:
        connection.executescript(SCHEMA)
        connection.commit()
    finally:
        connection.close()


def error(message, status=400):
    return jsonify({"error": message}), status


def require_confirmation():
    if request.headers.get("X-Change-Confirmed", "").lower() != "true":
        return error("Confirm the proposed change before saving it.", 428)
    return None


def read_payload():
    payload = request.get_json(silent=True)
    if not isinstance(payload, dict):
        return None, error("A JSON object is required.")
    return payload, None


def required_text(payload, field, label, maximum):
    value = payload.get(field, "")
    if not isinstance(value, str):
        return None, f"{label} must be text."
    value = value.strip()
    if not value:
        return None, f"{label} is required."
    if len(value) > maximum:
        return None, f"{label} must be {maximum} characters or fewer."
    return value, None


def optional_text(payload, field, maximum=1000):
    value = payload.get(field, "")
    if value is None:
        return "", None
    if not isinstance(value, str):
        return None, "Description must be text."
    value = value.strip()
    if len(value) > maximum:
        return None, f"Description must be {maximum} characters or fewer."
    return value, None


def normalized_date(value, field, required=False):
    label = "Due date" if field == "due_date" else "Event date"
    if value in (None, "") and not required:
        return None, None
    if not isinstance(value, str):
        return None, f"{label} must be an ISO date."
    try:
        parsed = date.fromisoformat(value)
    except ValueError:
        return None, f"{label} must be a valid calendar date."
    if parsed.isoformat() != value:
        return None, f"{label} must use YYYY-MM-DD format."
    return value, None


def normalized_time(value, field):
    label = "Start time" if field == "start_time" else "End time"
    if not isinstance(value, str):
        return None, f"{label} is required."
    try:
        parsed = time.fromisoformat(value)
    except ValueError:
        return None, f"{label} must be a valid time."
    if parsed.strftime("%H:%M") != value:
        return None, f"{label} must use 24-hour HH:MM format."
    return value, None


def task_values(payload):
    title, issue = required_text(payload, "title", "Title", 120)
    if issue:
        return None, issue
    description, issue = optional_text(payload, "description")
    if issue:
        return None, issue
    due_date, issue = normalized_date(payload.get("due_date"), "due_date")
    if issue:
        return None, issue
    priority = payload.get("priority", "medium")
    if priority not in ("high", "medium", "low"):
        return None, "Priority must be high, medium, or low."
    status = payload.get("status", "pending")
    if status not in ("pending", "completed"):
        return None, "Status must be pending or completed."
    return {
        "title": title,
        "description": description,
        "due_date": due_date,
        "priority": priority,
        "status": status,
    }, None


def event_values(payload):
    title, issue = required_text(payload, "title", "Title", 120)
    if issue:
        return None, issue
    description, issue = optional_text(payload, "description")
    if issue:
        return None, issue
    event_date, issue = normalized_date(payload.get("event_date"), "event_date", required=True)
    if issue:
        return None, issue
    start_time, issue = normalized_time(payload.get("start_time"), "start_time")
    if issue:
        return None, issue
    end_time, issue = normalized_time(payload.get("end_time"), "end_time")
    if issue:
        return None, issue
    if end_time <= start_time:
        return None, "End time must be later than start time."
    return {
        "title": title,
        "description": description,
        "event_date": event_date,
        "start_time": start_time,
        "end_time": end_time,
    }, None


def suggested_priority(due_date):
    if not due_date:
        return "low"
    days_remaining = (date.fromisoformat(due_date) - date.today()).days
    if days_remaining <= 2:
        return "high"
    if days_remaining <= 7:
        return "medium"
    return "low"


def event_conflict(connection, values, exclude_id=None):
    query = """
        SELECT id, title FROM events
        WHERE event_date = ? AND start_time < ? AND end_time > ?
    """
    parameters = [values["event_date"], values["end_time"], values["start_time"]]
    if exclude_id is not None:
        query += " AND id != ?"
        parameters.append(exclude_id)
    return connection.execute(query, parameters).fetchone()


def json_row(row):
    return dict(row) if row is not None else None


def create_app(test_config=None):
    app = Flask(__name__, static_folder=None)
    app.config.from_mapping(
        DATABASE=os.environ.get("DAYMARK_DB", str(Path(app.root_path) / "instance" / "daymark.sqlite")),
    )
    if test_config:
        app.config.update(test_config)

    initialize_database(app)
    app.teardown_appcontext(close_db)

    @app.get("/")
    def index():
        return send_from_directory(app.root_path, "index.html")

    @app.get("/static/<path:filename>")
    def frontend_asset(filename):
        if filename not in {"script.js", "style.css"}:
            return error("Asset not found.", 404)
        return send_from_directory(app.root_path, filename)

    @app.get("/api/health")
    def health():
        return jsonify({"status": "ok"})

    @app.get("/api/tasks")
    def list_tasks():
        rows = get_db().execute(
            """SELECT * FROM tasks
               ORDER BY due_date IS NULL, due_date,
               CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, id"""
        ).fetchall()
        result = []
        for row in rows:
            item = json_row(row)
            item["suggested_priority"] = suggested_priority(item["due_date"])
            result.append(item)
        return jsonify(result)

    @app.post("/api/tasks")
    def create_task():
        denied = require_confirmation()
        if denied:
            return denied
        payload, issue = read_payload()
        if issue:
            return issue
        values, issue = task_values(payload)
        if issue:
            return error(issue)
        connection = get_db()
        cursor = connection.execute(
            "INSERT INTO tasks (title, description, due_date, priority, status) VALUES (?, ?, ?, ?, ?)",
            tuple(values.values()),
        )
        connection.commit()
        item = json_row(connection.execute("SELECT * FROM tasks WHERE id = ?", (cursor.lastrowid,)).fetchone())
        item["suggested_priority"] = suggested_priority(item["due_date"])
        return jsonify(item), 201

    @app.put("/api/tasks/<int:task_id>")
    def update_task(task_id):
        denied = require_confirmation()
        if denied:
            return denied
        payload, issue = read_payload()
        if issue:
            return issue
        values, issue = task_values(payload)
        if issue:
            return error(issue)
        connection = get_db()
        if not connection.execute("SELECT id FROM tasks WHERE id = ?", (task_id,)).fetchone():
            return error("Task not found.", 404)
        connection.execute(
            """UPDATE tasks SET title = ?, description = ?, due_date = ?, priority = ?, status = ?
               WHERE id = ?""",
            (*values.values(), task_id),
        )
        connection.commit()
        item = json_row(connection.execute("SELECT * FROM tasks WHERE id = ?", (task_id,)).fetchone())
        item["suggested_priority"] = suggested_priority(item["due_date"])
        return jsonify(item)

    @app.delete("/api/tasks/<int:task_id>")
    def delete_task(task_id):
        denied = require_confirmation()
        if denied:
            return denied
        connection = get_db()
        cursor = connection.execute("DELETE FROM tasks WHERE id = ?", (task_id,))
        if cursor.rowcount == 0:
            return error("Task not found.", 404)
        connection.commit()
        return jsonify({"deleted": True, "id": task_id})

    @app.get("/api/events")
    def list_events():
        rows = get_db().execute(
            "SELECT * FROM events ORDER BY event_date, start_time, id"
        ).fetchall()
        return jsonify([json_row(row) for row in rows])

    @app.post("/api/events")
    def create_event():
        denied = require_confirmation()
        if denied:
            return denied
        payload, issue = read_payload()
        if issue:
            return issue
        values, issue = event_values(payload)
        if issue:
            return error(issue)
        connection = get_db()
        conflict = event_conflict(connection, values)
        if conflict:
            return error(f"This time overlaps with '{conflict['title']}'. Choose another slot.", 409)
        cursor = connection.execute(
            """INSERT INTO events (title, description, event_date, start_time, end_time)
               VALUES (?, ?, ?, ?, ?)""",
            tuple(values.values()),
        )
        connection.commit()
        item = connection.execute("SELECT * FROM events WHERE id = ?", (cursor.lastrowid,)).fetchone()
        return jsonify(json_row(item)), 201

    @app.put("/api/events/<int:event_id>")
    def update_event(event_id):
        denied = require_confirmation()
        if denied:
            return denied
        payload, issue = read_payload()
        if issue:
            return issue
        values, issue = event_values(payload)
        if issue:
            return error(issue)
        connection = get_db()
        if not connection.execute("SELECT id FROM events WHERE id = ?", (event_id,)).fetchone():
            return error("Event not found.", 404)
        conflict = event_conflict(connection, values, exclude_id=event_id)
        if conflict:
            return error(f"This time overlaps with '{conflict['title']}'. Choose another slot.", 409)
        connection.execute(
            """UPDATE events SET title = ?, description = ?, event_date = ?, start_time = ?, end_time = ?
               WHERE id = ?""",
            (*values.values(), event_id),
        )
        connection.commit()
        item = connection.execute("SELECT * FROM events WHERE id = ?", (event_id,)).fetchone()
        return jsonify(json_row(item))

    @app.delete("/api/events/<int:event_id>")
    def delete_event(event_id):
        denied = require_confirmation()
        if denied:
            return denied
        connection = get_db()
        cursor = connection.execute("DELETE FROM events WHERE id = ?", (event_id,))
        if cursor.rowcount == 0:
            return error("Event not found.", 404)
        connection.commit()
        return jsonify({"deleted": True, "id": event_id})

    @app.get("/api/suggestions")
    def list_suggestions():
        connection = get_db()
        tasks = connection.execute(
            """SELECT id, title, due_date FROM tasks WHERE status = 'pending'
               ORDER BY due_date IS NULL, due_date,
               CASE priority WHEN 'high' THEN 0 WHEN 'medium' THEN 1 ELSE 2 END, id LIMIT 8"""
        ).fetchall()
        reserved = []
        suggestions = []
        current_day = date.today()
        current_time = datetime.now().time()
        for task in tasks:
            due_limit = date.fromisoformat(task["due_date"]) if task["due_date"] else current_day + timedelta(days=7)
            final_day = min(max(due_limit, current_day + timedelta(days=1)), current_day + timedelta(days=7))
            candidate_day = current_day
            while candidate_day <= final_day:
                day_key = candidate_day.isoformat()
                events = connection.execute(
                    "SELECT start_time, end_time FROM events WHERE event_date = ?", (day_key,)
                ).fetchall()
                blocked = [(time.fromisoformat(event["start_time"]), time.fromisoformat(event["end_time"])) for event in events]
                blocked.extend((start, end) for event_day, start, end in reserved if event_day == day_key)
                first_hour = max(9, current_time.hour + (1 if current_time.minute else 0)) if candidate_day == current_day else 9
                for hour in range(first_hour, 17):
                    slot_start = time(hour, 0)
                    slot_end = time(hour + 1, 0)
                    if all(slot_start >= end or slot_end <= start for start, end in blocked):
                        suggestion = {
                            "task_id": task["id"],
                            "task_title": task["title"],
                            "event_date": day_key,
                            "start_time": slot_start.strftime("%H:%M"),
                            "end_time": slot_end.strftime("%H:%M"),
                        }
                        suggestions.append(suggestion)
                        reserved.append((day_key, slot_start, slot_end))
                        break
                else:
                    candidate_day += timedelta(days=1)
                    continue
                break
            if len(suggestions) == 3:
                break
        return jsonify(suggestions)

    return app


app = create_app()


if __name__ == "__main__":
    app.run(debug=True, host="127.0.0.1", port=int(os.environ.get("PORT", "5000")))