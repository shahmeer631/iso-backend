/**
 * Enroll a user into every PUBLISHED Academy course they do not already have.
 * Used by LTD activation and annual subscription invoice fulfillment.
 * Idempotent — safe to re-run; never creates duplicate enrollments for the same course.
 */

import { Prisma } from "@prisma/client";
import prisma from "../shared/prisma";

type EnrollmentTx = {
  course: typeof prisma.course;
  enrollment: typeof prisma.enrollment;
  user: typeof prisma.user;
};

export async function autoEnrollPublishedCourses(
  tx: EnrollmentTx | Prisma.TransactionClient,
  userId: string,
): Promise<number> {
  const courses = await tx.course.findMany({
    where: { status: "PUBLISHED" },
    select: { id: true },
  });
  if (courses.length === 0) return 0;

  const existing = await tx.enrollment.findMany({
    where: { userId },
    select: { courseId: true },
  });
  const have = new Set(existing.map((e) => e.courseId));
  const missing = courses.filter((c) => !have.has(c.id));
  if (missing.length === 0) return 0;

  for (const course of missing) {
    const already = await tx.enrollment.findFirst({
      where: { userId, courseId: course.id },
      select: { id: true },
    });
    if (already) continue;
    try {
      await tx.enrollment.create({
        data: { userId, courseId: course.id },
      });
    } catch {
      // Concurrent dashboard/progress requests may insert the same pair.
    }
  }

  const enrollmentsCount = await tx.enrollment.count({ where: { userId } });
  await tx.user.update({
    where: { id: userId },
    data: { enrollmentsCount },
  });

  return missing.length;
}

export { planIncludesCourses } from "./planFeatures";
