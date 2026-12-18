import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { AskTippyView } from "./AskTippyView";

describe("AskTippyView", () => {
  afterEach(() => {
    cleanup();
  });

  it("answers creator commands on the Ask Tippy destination", async () => {
    render(
      <AskTippyView
        onOpenHome={vi.fn()}
        onOpenHighlights={vi.fn()}
        onNewProject={vi.fn()}
      />,
    );
    expect(screen.getByTestId("ask-tippy-board")).toBeTruthy();
    fireEvent.change(screen.getByTestId("tippy-composer"), {
      target: { value: "find my best highlights" },
    });
    fireEvent.click(screen.getByTestId("tippy-submit"));
    const reply = await screen.findByTestId("tippy-reply");
    expect(reply.textContent).toMatch(/Highlights/i);
  });
});
