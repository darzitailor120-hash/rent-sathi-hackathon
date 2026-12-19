import { z } from "zod";

/**
 * Plain-English messages for the built-in checks, so a form never shows Zod's own wording
 * ("String must contain at least 2 character(s)"). A schema's own message still wins.
 * Shared by the API and the app, so both say the same thing.
 */
z.setErrorMap((issue, ctx) => {
  switch (issue.code) {
    case z.ZodIssueCode.too_small:
      if (issue.type === "string") return { message: Number(issue.minimum) <= 1 ? "This field is required" : `Enter at least ${issue.minimum} characters` };
      if (issue.type === "number") return { message: `Must be ${issue.inclusive ? "at least" : "more than"} ${issue.minimum}` };
      if (issue.type === "array") return { message: Number(issue.minimum) <= 1 ? "Choose at least one" : `Choose at least ${issue.minimum}` };
      break;
    case z.ZodIssueCode.too_big:
      if (issue.type === "string") return { message: `Keep it to ${issue.maximum} characters or fewer` };
      if (issue.type === "number") return { message: `Must be ${issue.inclusive ? "at most" : "less than"} ${issue.maximum}` };
      if (issue.type === "array") return { message: `Choose up to ${issue.maximum}` };
      break;
    case z.ZodIssueCode.invalid_type:
      if (issue.received === "undefined" || issue.received === "null") return { message: "This field is required" };
      if (issue.expected === "number" && issue.received === "nan") return { message: "Enter a number" };
      if (issue.expected === "number") return { message: "Enter a number" };
      break;
    case z.ZodIssueCode.invalid_string:
      if (issue.validation === "email") return { message: "Enter a valid email address" };
      if (issue.validation === "url") return { message: "Enter a valid link" };
      break;
    case z.ZodIssueCode.not_multiple_of:
      return { message: "Enter a whole number" };
    case z.ZodIssueCode.invalid_enum_value:
      return { message: "Choose one of the options" };
  }
  return { message: ctx.defaultError };
});
