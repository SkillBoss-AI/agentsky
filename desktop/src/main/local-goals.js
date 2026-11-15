"use strict";

const crypto = require("node:crypto");

const GOAL_MAX_TURNS = 20;
const GOAL_DONE_MARK = "<!-- agentsky:goal-complete -->";
const GOAL_BLOCKED_MARK = "<!-- agentsky:goal-blocked -->";

/** A new goal for a chat on this Mac, in the shape the composer reads a cloud goal in. */
function newLocalGoal(objective, now = new Date()) {
  const at = now.toISOString();
  return { id: crypto.randomUUID(), objective: String(objective), status: "active", iteration: 0, max_iterations: GOAL_MAX_TURNS, created_at: at, updated_at: at };
}

/** What the agent is told for one turn of a goal: the objective, how far along it is, and how to say it finished or is stuck. */
function goalTurnPrompt(goal) {
  return [
    `Goal: ${goal.objective}`,
    "",
    `Work toward this goal until it is fully done. This is turn ${goal.iteration + 1} of at most ${goal.max_iterations}, and your earlier work in this chat carries over.`,
    "Do not stop to ask for confirmation: make the reasonable choice and keep going.",
    `When the goal is fully done and you have checked it, end your reply with this exact line: ${GOAL_DONE_MARK}`,
    `If you cannot go further without the person, say exactly what you need and end your reply with this exact line: ${GOAL_BLOCKED_MARK}`,
    "Otherwise end your turn normally and you will be asked to continue.",
  ].join("\n");
}

/** The words a continuation turn shows in the chat. */
function goalContinuationText(goal) {
  return `Keep working toward the goal (turn ${goal.iteration + 1} of ${goal.max_iterations}).`;
}

/** A goal with a new status, stamped now. */
function withGoalStatus(goal, status, now = new Date()) {
  return { ...goal, status, updated_at: now.toISOString() };
}

/**
 * Where a goal stands after one of its turns ended, and whether another turn follows. A stopped or failed turn pauses
 * it; the agent's own mark completes or pauses it; running out of turns pauses it so a person decides.
 */
function goalAfterTurn(goal, { reply = "", stopped = false, failed = false } = {}, now = new Date()) {
  if (!goal || goal.status !== "active") return { goal, next: false };
  if (stopped || failed) return { goal: withGoalStatus(goal, "paused", now), next: false };
  const text = String(reply ?? "");
  if (text.includes(GOAL_DONE_MARK)) return { goal: withGoalStatus(goal, "completed", now), next: false };
  if (text.includes(GOAL_BLOCKED_MARK)) return { goal: withGoalStatus(goal, "paused", now), next: false };
  const counted = { ...goal, iteration: goal.iteration + 1, updated_at: now.toISOString() };
  if (counted.iteration >= counted.max_iterations) return { goal: withGoalStatus(counted, "paused", now), next: false };
  return { goal: counted, next: true };
}

/**
 * The goals of the chats on this Mac: each is saved on its chat, so it outlives the app, and each finished turn of an
 * active goal starts the next. A goal left active with no turn running (the app quit mid-turn) reads as paused.
 */
function createLocalGoalRunner({ chat, save, running, start, report }) {
  const keep = (chatId, goal) => { save(chatId, goal); return goal; };
  const turn = (entry, text) => start({ chatId: entry.chatId, agent: entry.agent, cliSessionId: entry.cliSessionId ?? null, text, goalTurn: true });
  return {
    begin: (chatId, objective) => keep(chatId, newLocalGoal(objective)),
    promptFor: (chatId, text) => {
      const goal = chat(chatId)?.goal;
      return goal ? goalTurnPrompt(goal) : text;
    },
    afterTurn(chatId, agent, cliSessionId, outcome) {
      const entry = chat(chatId);
      if (entry?.goal?.status !== "active") return false;
      const { goal, next } = goalAfterTurn(entry.goal, outcome);
      keep(chatId, goal);
      if (!next || entry.lifted) return false;
      Promise.resolve()
        .then(() => start({ chatId, agent, cliSessionId: cliSessionId ?? entry.cliSessionId ?? null, text: goalContinuationText(goal), goalTurn: true }))
        .catch((error) => { keep(chatId, withGoalStatus(goal, "paused")); report(chatId, error); });
      return true;
    },
    read(chatId) {
      const goal = chat(chatId)?.goal ?? null;
      return goal?.status === "active" && !running(chatId) ? keep(chatId, withGoalStatus(goal, "paused")) : goal;
    },
    async set(chatId, objective) {
      const entry = chat(chatId);
      if (!entry) throw new Error("This chat is no longer on this Mac.");
      const goal = keep(chatId, newLocalGoal(objective));
      if (!running(chatId)) await turn(entry, goal.objective);
      return goal;
    },
    pause(chatId) {
      const goal = chat(chatId)?.goal ?? null;
      return goal ? keep(chatId, withGoalStatus(goal, "paused")) : null;
    },
    async resume(chatId) {
      const entry = chat(chatId);
      if (!entry?.goal) return null;
      const goal = keep(chatId, { ...withGoalStatus(entry.goal, "active"), iteration: 0 });
      if (!running(chatId)) await turn(entry, goalContinuationText(goal));
      return goal;
    },
    clear(chatId) {
      if (chat(chatId)) save(chatId, null);
      return null;
    },
  };
}

module.exports = { createLocalGoalRunner, GOAL_BLOCKED_MARK, GOAL_DONE_MARK, GOAL_MAX_TURNS, goalAfterTurn, goalContinuationText, goalTurnPrompt, newLocalGoal, withGoalStatus };
