import httpStatus from "http-status";
import { LessonService } from "./lesson.service";
import catchAsync from "../../../shared/catchAsync";
import sendResponse from "../../../shared/sendResponse";
import ApiError from "../../../errors/ApiErrors";
import {
  applyAcademyLessonAccessToLessonList,
  assertCanAccessLessonContent,
  canAccessLessonContent,
} from "../../../helpars/academyLessonAccess";
import {
  localizeLessonRecord,
  readAcademyLocale,
} from "../../../helpars/contentLocalization";
import { DEFAULT_LOCALE } from "../../../helpars/locales";

const createLesson = catchAsync(async (req, res) => {
  const result = await LessonService.createLesson(req.body);

  sendResponse(res, {
    statusCode: httpStatus.CREATED,
    success: true,
    message: "Lesson created successfully",
    data: result,
  });
});

const getLessonsByCourse = catchAsync(async (req, res) => {
  const { courseId } = req.params;
  const userId = (req as any).user?.id as string | undefined;

  const result = await LessonService.getLessonsByCourse(courseId);
  const secured = await applyAcademyLessonAccessToLessonList(result, userId);
  const locale = readAcademyLocale(req);
  const data =
    locale === DEFAULT_LOCALE
      ? secured
      : await Promise.all(
          (secured || []).map((lesson: any) =>
            localizeLessonRecord(lesson, locale),
          ),
        );

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: "Lessons retrieved successfully",
    data,
  });
});

const getAllLessons = catchAsync(async (req, res) => {
  const result = await LessonService.getAllLessons();
  const locale = readAcademyLocale(req);
  const data =
    locale === DEFAULT_LOCALE
      ? result
      : await Promise.all(
          (result || []).map((lesson: any) =>
            localizeLessonRecord(lesson, locale),
          ),
        );

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: "Lessons retrieved successfully",
    data,
  });
});

const getSingleLesson = catchAsync(async (req, res) => {
  const { id } = req.params;
  const userId = (req as any).user?.id as string | undefined;

  const result = await LessonService.getSingleLesson(id);
  if (!result) {
    throw new ApiError(httpStatus.NOT_FOUND, "Lesson not found");
  }

  await assertCanAccessLessonContent(userId, result.courseId, result.id);

  const decision = await canAccessLessonContent(
    userId,
    result.courseId,
    result.id,
  );

  const payload = {
    ...result,
    isLocked: false,
    isFreePreview: decision.isFreePreview,
    freeAccessRank: decision.rank,
  };

  const locale = readAcademyLocale(req);
  const data =
    locale === DEFAULT_LOCALE
      ? payload
      : await localizeLessonRecord(payload as any, locale);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: "Lesson retrieved successfully",
    data,
  });
});

const updateLesson = catchAsync(async (req, res) => {
  const { id } = req.params;

  const result = await LessonService.updateLesson(id, req.body);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: "Lesson updated successfully",
    data: result,
  });
});

const deleteLesson = catchAsync(async (req, res) => {
  const { id } = req.params;

  const result = await LessonService.deleteLesson(id);

  sendResponse(res, {
    statusCode: httpStatus.OK,
    success: true,
    message: "Lesson deleted successfully",
    data: result,
  });
});

export const LessonController = {
  createLesson,
  getLessonsByCourse,
  getAllLessons,
  getSingleLesson,
  updateLesson,
  deleteLesson,
};
