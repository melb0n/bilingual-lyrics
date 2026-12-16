"use client";

import ErrorDetails from "@/components/ErrorDetails";

export default function GlobalError(props: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body>
        <ErrorDetails {...props} />
      </body>
    </html>
  );
}
