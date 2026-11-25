import { describe, expect, it } from 'vitest';
import { compileProject } from '../src/compiler/index.js';
import { checkTutorial, TUTORIALS } from '../src/tutorials/index.js';

describe('tutorials', () => {
  it('have unique ids', () => {
    expect(new Set(TUTORIALS.map((t) => t.id)).size).toBe(TUTORIALS.length);
  });

  for (const tutorial of TUTORIALS) {
    describe(tutorial.id, () => {
      it('solution compiles cleanly and passes the check', () => {
        const solution = tutorial.solution();
        const errors = compileProject(solution).diagnostics.filter((d) => d.severity !== 'info');
        expect(errors).toEqual([]);
        const result = checkTutorial(tutorial, solution);
        expect(result, result.message).toMatchObject({ passed: true });
      });

      it('starter does not pass the check', () => {
        expect(checkTutorial(tutorial, tutorial.starter()).passed).toBe(false);
      });
    });
  }
});
