# Daymark: Smart Task Organizer & Calendar Planner

A local Flask and SQLite planner for tasks, events, deadline-aware priority suggestions, and conflict-free focus slots.

## Run

Python 3.10+ is required.

```powershell
py -m pip install -r requirements.txt
py app.py
```

Open <http://127.0.0.1:5000>. The SQLite database is created at `instance/daymark.sqlite` on first run. Set `DAYMARK_DB` to use a different database file.

## Use

- Add, edit, complete, or delete a task from Overview or My tasks.
- Switch the calendar between day, week, and month; add or edit events from the calendar.
- Review suggested focus slots and choose **Review slot** to prepare an event.
- Every create, edit, completion toggle, and deletion shows a change preview first. Only **Confirm** sends the write request; **Cancel** leaves saved data unchanged.
- Event writes are rejected if their date or time is invalid or if the interval overlaps another event.

## API

Read endpoints: `GET /api/tasks`, `GET /api/events`, and `GET /api/suggestions`.

Write endpoints: `POST /api/tasks`, `PUT|DELETE /api/tasks/<id>`, `POST /api/events`, and `PUT|DELETE /api/events/<id>`. Writes require the `X-Change-Confirmed: true` header, in addition to validated JSON data.

Run the API checks with `py -m unittest -v`.