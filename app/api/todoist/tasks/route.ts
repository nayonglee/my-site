export const runtime = "nodejs";

type TasksPage = {
    results: any[];
    next_cursor?: string | null;
};

function durationToMinutes(task: any): number | null {
    // v1 task object: duration: { amount, unit } or null :contentReference[oaicite:2]{index=2}
    const d = task?.duration;

    // case A: duration object {amount, unit}
    if (d && typeof d === "object") {
        const amountRaw = d.amount;
        const unit = d.unit;
        const amount = typeof amountRaw === "number" ? amountRaw : typeof amountRaw === "string" ? parseInt(amountRaw, 10) : NaN;
        if (!Number.isFinite(amount)) return null;
        if (unit === "minute") return amount;
        if (unit === "day") return amount * 1440;
    }

    // case B: duration number + duration_unit string (일부 응답/엔드포인트에서 이런 형태도 보임)
    if (typeof task?.duration === "number") {
        const unit = task?.duration_unit;
        if (unit === "minute") return task.duration;
        if (unit === "day") return task.duration * 1440;
    }

    return null;
}

function dueToDatetimeString(task: any): string | null {
    // endpoint/버전에 따라 due가 due.date / due.datetime / due_datetime 등으로 흔들릴 수 있어서 전부 받음
    const due = task?.due;
    const candidate =
        (typeof due?.datetime === "string" && due.datetime) ||
        (typeof due?.date === "string" && due.date) ||
        (typeof task?.due_datetime === "string" && task.due_datetime) ||
        null;

    return candidate;
}

export async function GET() {
    try {
        const token = process.env.TODOIST_API_TOKEN;
        if (!token) {
            return Response.json(
                { error: "TODOIST_API_TOKEN이 없음. .env.local에 넣고 서버 재시작 필요." },
                { status: 500 }
            );
        }

        const all: any[] = [];
        let cursor: string | null = null;

        for (let i = 0; i < 10; i++) {
            const url = new URL("https://api.todoist.com/api/v1/tasks");
            url.searchParams.set("limit", "200");
            if (cursor) url.searchParams.set("cursor", cursor);

            const res = await fetch(url.toString(), {
                headers: { Authorization: `Bearer ${token}` },
                cache: "no-store",
            });

            const text = await res.text();
            if (!res.ok) return Response.json({ error: text.slice(0, 800) }, { status: res.status });

            const page: TasksPage = JSON.parse(text);
            if (!Array.isArray(page.results)) break;

            all.push(...page.results);
            if (!page.next_cursor) break;
            cursor = page.next_cursor;
        }

        // 프론트가 흔들리지 않게 “정규화”해서 내려줌
        const tasks = all.map((t) => ({
            id: String(t.id),
            content: String(t.content ?? ""),
            due: dueToDatetimeString(t), // 시간 포함 ISO 문자열 또는 null
            duration_minutes: durationToMinutes(t), // 분 단위 또는 null
            // 디버깅용으로 원본 duration도 같이 내려줌(원하면 나중에 지워도 됨)
            _raw_duration: t.duration ?? null,
        }));

        return Response.json({ tasks });
    } catch (e: any) {
        return Response.json({ error: e?.message ?? "unknown error" }, { status: 500 });
    }
}