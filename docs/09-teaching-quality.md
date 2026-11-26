# 09 · Teaching quality bar

Every lesson a coding AI writes for KeepUp must meet this bar. Reread it before writing a course.

## Who the learner is

Someone who **shipped a working app**, mostly by prompting an AI. They are capable, motivated and short on time. They often have *recognition* knowledge ("I've seen `useEffect`") without *generative* knowledge ("I could write it, and I know when not to"). They may have gaps in fundamentals that the AI papered over. They should never be made to feel stupid for that.

**The goal is that they can explain, change and debug their own app without the AI, and can judge whether the AI's next change is right.**

## Principles

1. **Their app first, then the general idea.** Open with a feature or file they recognise, explain the concept, then generalise. A lesson that could be about any app is a failed lesson.
2. **Active over passive.** Roughly a third of lesson time should be the learner *doing*: predicting, ordering, writing code, explaining. Every concept section is followed by an activity that tests it.
3. **Retrieval, not recognition.** Prefer "predict the output", "write the function" and "explain where you'd look" over "which of these is true?". When you use multiple choice, make the distractors real misconceptions.
4. **One idea at a time.** Introduce at most 2-3 new terms per lesson, and define each the first time it appears. If you need more, split the lesson.
5. **Concrete before abstract.** Show the code or the diagram, then name the pattern.
6. **Teach the failure modes.** For every capability, ask "what goes wrong when someone doesn't understand this?" (a missing `await`, a leaked secret, a non-idempotent retry, an N+1 query, an in-memory cache on a scaled service). These are the most valuable things to teach, and the most common bugs in AI-written code.
7. **Honest about uncertainty.** If you are not sure how a part of their code behaves, say so and teach the learner how to find out (logs, devtools, a quick experiment).
8. **Adaptive by design.** Every high-risk capability gets a remediation path that teaches it *differently*. Every track gets at least one deep dive for strong learners.

## Language-track lessons

- Cover the idiom *as their code uses it*, then the one or two alternatives they'll meet in the wild.
- Include at least one runnable activity (`code-exercise`, `predict-output` with a runnable language, or a `playground`).
- Version-specific behaviour matters (React 19 vs 18, Next 15 vs 14, Python 3.12). Name the version when it changes the answer.

## Architecture-track lessons

- Start with a **diagram** of the relevant part of *their* system.
- Use **scenarios**: "a user reports X", "traffic triples", "the key leaked", "Resend is down for 10 minutes".
- Include at least one `free-response` with a concrete rubric, or an `ordering` of an incident or pipeline.
- Name trade-offs explicitly (a `comparison` visual works well). There is rarely one right answer, so teach the reasoning.

## Accuracy checklist (every lesson)

- [ ] Every `code` section with a `file` is copied from the project, not paraphrased.
- [ ] Every claim about their app is backed by a file you actually read.
- [ ] Code exercises: the starter fails, the solution passes, and the prompt specifies everything the tests check.
- [ ] Multiple-choice: exactly the intended options are `correct`, and every distractor has `feedback`.
- [ ] predict-output: the `answer` is exactly what the code prints.
- [ ] Charts with invented numbers are labelled illustrative.
- [ ] No secret values anywhere.

## Style

- Second person, present tense, active voice. Short paragraphs.
- No filler ("In this lesson we will…", "Great question!"). No "simply", "just", "obviously" or "easy".
- Use **bold** for the one or two terms being taught, and `code` for identifiers.
- Lesson titles say what the learner will *understand*: "Promises and async/await in your signup route", not "Async".
