const COPY: Record<string, { title: string; lede: string }> = {
  templates: {
    title: "Templates",
    lede: "Saved layouts and clip templates will live here. Nothing is packaged yet.",
  },
  integrations: {
    title: "Integrations",
    lede: "OBS, StreamReady, and connected tools settle here. Open Integrations from the rail to reach live capture.",
  },
  brand: {
    title: "Brand Kit",
    lede: "Brand colors, fonts, and assets will sit here once connected.",
  },
  analytics: {
    title: "Analytics",
    lede: "Performance insights will appear here without crowding the creative loop.",
  },
  "processing-jobs": {
    title: "Processing Jobs",
    lede: "Jobs run per project. A global processing queue view is not wired yet.",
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
        <p className="eyebrow">Tippy Studio</p>
        <h1>{copy.title}</h1>
        <p className="lede">{copy.lede}</p>
      </div>
    </section>
  );
}
