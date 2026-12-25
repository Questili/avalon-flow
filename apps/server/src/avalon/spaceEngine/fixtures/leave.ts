/** An invented Space where whoever is an approver answers, and the asker and the approvers are told. */
export const LEAVE = `space: leave
name: Leave
icon: calendar
kinds:
  requests:
    title: called
    words: { one: Request, many: Requests, add: Ask for time off }
    asks: [called, first_day]
    fields:
      called: { type: text, need: true, words: Name }
      who: { type: person, need: true, start: "me", words: Person }
      first_day: { type: date, need: true }
      answer: { type: text, words: Answer }
    stages: { asked: {}, approved: {}, refused: {} }
    moves:
      approve:
        from: [asked]
        to: approved
        offers: [answer]
        only_if: { say: "Someone else has to approve your own time off.", is: "who != me" }
      refuse: { from: [asked], to: refused, asks: [answer] }
      ask_again: { from: [approved, refused], to: asked, clears: [answer] }
    done: "stage = 'refused' or (stage = 'approved' and first_day < today)"
    waits:
      answer: { on: approver, while: "stage = 'asked' and who != me", say: "Approve or refuse" }
      starts: { on: approver, by: first_day, while: "stage = 'asked' and who != me" }
roles:
  team:
    requests: { see: "who = me", show: all, do: [add, ask_again] }
  approver:
    requests: { see: all, show: all, do: [approve, refuse] }
automations:
  asked: { when: { added: requests }, tell: approver }
  approved: { when: { moved: requests, to: approved }, tell: who }
  refused: { when: { moved: requests, to: refused }, tell: who }
screens:
  home:
    do: { buttons: [add requests] }
    open: { list: requests, where: "stage = 'asked'", show: [called, who, first_day], sort: first_day }
    all: { list: requests, show: [called, who, first_day, stage], sort: -first_day }
examples:
  - say: Zoya asks for Monday and Rhea approves it. Nobody approves their own.
    today: 2026-12-10
    me: rhea
    people: { rhea: [approver, team], zoya: team }
    steps:
      - { add: requests, as: trip, with: { called: Goa, who: zoya, first_day: 2026-12-14 }, who: zoya }
      - { expect: { trip.done: false } }
      - { move: trip, by: approve }
      - { expect: { trip.done: false } }
      - { day: 2026-12-14 }
      - { expect: { trip.done: false } }
      - { day: 2026-12-15 }
      - { expect: { trip.done: true } }
      - { add: requests, as: mine, with: { called: Home, who: rhea, first_day: 2026-12-14 } }
      - { refuse: { move: mine, by: approve }, because: only_if }
      - { move: mine, by: refuse, with: { answer: Too busy } }
      - { expect: { mine.done: true } }
      - { move: mine, by: ask_again }
      - { expect: { mine.done: false } }
`;
