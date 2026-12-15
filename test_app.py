import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

from app import create_app


class PlannerApiTests(unittest.TestCase):
    def setUp(self):
        self.temporary_directory = tempfile.TemporaryDirectory()
        database = Path(self.temporary_directory.name) / "test.sqlite"
        self.app = create_app({"TESTING": True, "DATABASE": str(database)})
        self.client = self.app.test_client()
        self.confirmed = {"X-Change-Confirmed": "true"}

    def tearDown(self):
        self.temporary_directory.cleanup()

    def create_event(self, title, start, end):
        return self.client.post(
            "/api/events",
            headers=self.confirmed,
            json={
                "title": title,
                "description": "",
                "event_date": "2030-04-12",
                "start_time": start,
                "end_time": end,
            },
        )

    def test_write_without_confirmation_is_rejected_without_saving(self):
        response = self.client.post("/api/tasks", json={"title": "Keep this pending"})
        self.assertEqual(response.status_code, 428)
        self.assertEqual(self.client.get("/api/tasks").json, [])

    def test_confirmed_task_create_and_status_update(self):
        response = self.client.post(
            "/api/tasks",
            headers=self.confirmed,
            json={"title": "Ship the brief", "due_date": "2030-04-12", "priority": "high"},
        )
        self.assertEqual(response.status_code, 201)
        task_id = response.json["id"]
        self.assertEqual(response.json["status"], "pending")

        update = self.client.put(
            f"/api/tasks/{task_id}",
            headers=self.confirmed,
            json={**response.json, "status": "completed"},
        )
        self.assertEqual(update.status_code, 200)
        self.assertEqual(update.json["status"], "completed")

    def test_invalid_calendar_date_is_rejected(self):
        response = self.client.post(
            "/api/tasks",
            headers=self.confirmed,
            json={"title": "Bad date", "due_date": "2030-02-30"},
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.client.get("/api/tasks").json, [])

    def test_overlapping_event_is_rejected_but_adjacent_event_is_allowed(self):
        first = self.create_event("Planning", "09:00", "10:00")
        self.assertEqual(first.status_code, 201)

        overlap = self.create_event("Review", "09:30", "10:30")
        self.assertEqual(overlap.status_code, 409)

        adjacent = self.create_event("Review", "10:00", "10:30")
        self.assertEqual(adjacent.status_code, 201)
        self.assertEqual(len(self.client.get("/api/events").json), 2)

    def test_event_cannot_end_before_it_starts(self):
        response = self.create_event("Invalid", "11:00", "10:00")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.client.get("/api/events").json, [])

    def test_event_update_checks_conflicts_and_excludes_itself(self):
        first = self.create_event("Planning", "09:00", "10:00").json
        second = self.create_event("Review", "10:00", "11:00").json

        conflict = self.client.put(
            f"/api/events/{second['id']}",
            headers=self.confirmed,
            json={**second, "start_time": "09:30", "end_time": "10:30"},
        )
        self.assertEqual(conflict.status_code, 409)

        no_change = self.client.put(
            f"/api/events/{first['id']}", headers=self.confirmed, json=first
        )
        self.assertEqual(no_change.status_code, 200)

    def test_overdue_pending_task_gets_a_future_suggestion(self):
        self.client.post(
            "/api/tasks",
            headers=self.confirmed,
            json={"title": "Overdue follow-up", "due_date": (date.today() - timedelta(days=1)).isoformat()},
        )

        suggestions = self.client.get("/api/suggestions").json
        self.assertTrue(suggestions)
        self.assertGreaterEqual(date.fromisoformat(suggestions[0]["event_date"]), date.today())

    def test_static_route_only_serves_frontend_assets(self):
        asset_response = self.client.get("/static/script.js")
        self.assertEqual(asset_response.status_code, 200)
        asset_response.close()
        self.assertEqual(self.client.get("/static/app.py").status_code, 404)
        self.assertEqual(self.client.get("/static/instance/test.sqlite").status_code, 404)


if __name__ == "__main__":
    unittest.main()