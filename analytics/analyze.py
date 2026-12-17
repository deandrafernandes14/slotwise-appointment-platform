"""Reads the CSV exported from the owner dashboard, cleans it, writes Power BI-ready files.
Usage: python analyze.py export.csv"""
import sys, pandas as pd
df = pd.read_csv(sys.argv[1] if len(sys.argv) > 1 else "export.csv")
df["starts_at"] = pd.to_datetime(df["starts_at"], errors="coerce", utc=True)
df["price"] = pd.to_numeric(df["price"], errors="coerce").fillna(0)
df = df.dropna(subset=["starts_at"]).drop_duplicates("id")
df["month"] = df["starts_at"].dt.strftime("%Y-%m")
df["weekday"] = df["starts_at"].dt.day_name()
df["hour"] = df["starts_at"].dt.hour
done = df[df.status == "completed"]
df.to_csv("clean_appointments.csv", index=False)
done.groupby("month").agg(bookings=("id", "count"), revenue=("price", "sum")).to_csv("monthly_summary.csv")
done.groupby("service").agg(bookings=("id", "count"), revenue=("price", "sum")).sort_values("bookings", ascending=False).to_csv("service_summary.csv")
print("Cancellation %:", round((df.status == "cancelled").mean() * 100, 1))
print("Busiest weekday:", df.weekday.mode()[0], "| busiest hour:", df.hour.mode()[0])
