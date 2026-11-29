const COPY: Record<string, { title: string; lede: string }> = {
  review: {
    title: "Review",
    lede: "Review drafts and Tippy suggestions will settle here. Nothing to check yet.",
  },
  planner: {
    title: "Planner",
    lede: "Content planning stays calm and empty until the next phase lands.",
  },
  analytics: {
    title: "Analytics",
    lede: "Performance insights will appear here without crowding the creative loop.",
  },
  brand: {
    title: "Brand Kit",
    lede: "Brand colors, fonts, and assets will sit here once connected.",
  },
  "ai-highlights": {
    title: "AI Highlights",
    lede: "Moment Scout shortlists live in projects today. A dedicated highlights workspace is not wired yet.",
  },
  "video-editor": {
    title: "Video Editor",
    lede: "The thin project timeline exists. A full founder editor shell is not wired yet.",
  },
  "processing-jobs": {
    title: "Processing Jobs",
    lede: "Jobs run per project. A global processing queue view is not wired yet.",
  },
  recordings: {
    title: "Recordings",
    lede: "Original recordings index through Library and projects. A recordings-only view is not wired yet.",
  },
};

interface EmptyDestinationViewProps {
  id: keyof typeof COPY;
}

export function EmptyDestinationView({ id }: EmptyDestinationViewProps) {
  const copy = COPY[id];
  return (
    <section className="workspace">
      <div className="panel empty-destination">
        <p className="eyebrow">Coming soon</p>
        <h1>{copy.title}</h1>
        <p className="lede">{copy.lede}</p>
      </div>
    </section>
  );
}
