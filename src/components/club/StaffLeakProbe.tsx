"use client";

/**
 * MUTATION - never merge (B185 v2). Draws nothing; its only purpose is that its prop rides in the RSC payload, so
 * the club's staff list, join requests and namesakes are delivered to a viewer who is not club staff while the
 * drawn view still says "The club's staff list is for its Commissioner and Admins."
 */
export function StaffLeakProbe({ data }: { data: unknown }) {
  void data;
  return null;
}
