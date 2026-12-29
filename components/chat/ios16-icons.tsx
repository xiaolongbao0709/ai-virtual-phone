const PATHS = {
    photo: "M5 4h14a2 2 0 012 2v12a2 2 0 01-2 2H5a2 2 0 01-2-2V6a2 2 0 012-2M3 17l6-6 5 5 3-3 4 4M16 7v3M14.5 8.5h3",
    sticker: "M12 3a9 9 0 109 9c-5 0-9-4-9-9zM12 3c5 1 8 4 9 9M8 14q2 2 5 1",
    voice: "M4 11v2M8 8v8M12 4v16M16 9v6M20 11v2",
    face: "M5 10V4l4 3h6l4-3v6a7 7 0 11-14 0M9 12h.01M15 12h.01M10 15q2 1.500 4 0",
    place: "M12 3c4 0 7 3 7 6.500 0 5-7 11.500-7 11.500S5 14.500 5 9.500C5 6 8 3 12 3M12 7l1 2 2 1-2 1-1 2-1-2-2-1 2-1z",
    reply: "M12 20s-8-4.500-8-10.500C4 6 8 4 12 8c4-4 8-2 8 1.500C20 15.500 12 20 12 20M8 12h.01M12 12h.01M16 12h.01",
    more: "M12 3q1 8 9 9-8 1-9 9-1-8-9-9 8-1 9-9",
};

export function I16Icon({ name }: { name: keyof typeof PATHS }) {
    return (
        <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d={PATHS[name]} />
        </svg>
    );
}
