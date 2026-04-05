// --- State ---
const state = {
  view: 'input', // input | editor | runner | complete
  plan: {
    exercises: []
  },
  runner: {
    currentExerciseIndex: 0,
    currentSet: 1,
    phase: 'ready', // ready | resting
    restSeconds: 90,
    restRemaining: 0,
    timerId: null,
    startTime: null
  }
};

// --- DOM Refs ---
const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => document.querySelectorAll(sel);

const views = {
  input: () => $('#view-input'),
  editor: () => $('#view-editor'),
  runner: () => $('#view-runner'),
  complete: () => $('#view-complete')
};

// --- Parser ---
const EQUIPMENT_KEYWORDS = [
  'barbell', 'dumbbell', 'dumbbells', 'kettlebell', 'kettlebells',
  'cable', 'cable machine', 'machine', 'smith machine',
  'band', 'resistance band', 'resistance bands',
  'bench', 'incline bench', 'decline bench', 'flat bench',
  'pull-up bar', 'pullup bar', 'chin-up bar',
  'ez bar', 'ez-bar', 'trap bar',
  'medicine ball', 'stability ball', 'foam roller',
  'trx', 'suspension trainer', 'rings',
  'plate', 'plates', 'bodyweight', 'none'
];

function parsePlan(text) {
  const lines = text.split('\n').map(l => l.trim()).filter(l => l.length > 0);
  const exercises = [];

  for (const line of lines) {
    const exercise = parseLine(line);
    if (exercise) exercises.push(exercise);
  }

  return exercises;
}

function parseLine(line) {
  // Remove leading numbering: "1.", "1)", "Step 1:", "- ", "* "
  let name = line.replace(/^(?:\d+[\.\)]\s*|step\s*\d+[:\s]*|[-*]\s+)/i, '').trim();
  if (!name) return null;

  let sets = null;
  let reps = null;
  let equipment = '';

  // Try to extract sets x reps pattern: "4x8", "4 x 8", "4×8"
  const setsRepsMatch = name.match(/(\d+)\s*[x×X]\s*(\d+(?:\s*-\s*\d+)?)/);
  if (setsRepsMatch) {
    sets = parseInt(setsRepsMatch[1]);
    reps = setsRepsMatch[2].replace(/\s/g, '');
  }

  // Try "N sets of M reps" or "N sets, M reps"
  if (!sets) {
    const setsMatch = name.match(/(\d+)\s*sets?/i);
    if (setsMatch) sets = parseInt(setsMatch[1]);
  }
  if (!reps) {
    const repsMatch = name.match(/(\d+(?:\s*-\s*\d+)?)\s*reps?/i);
    if (repsMatch) reps = repsMatch[1].replace(/\s/g, '');
  }

  // Extract equipment
  const lowerLine = line.toLowerCase();
  for (const eq of EQUIPMENT_KEYWORDS) {
    if (lowerLine.includes(eq)) {
      // Prefer the longest match
      if (eq.length > equipment.length) {
        equipment = eq;
      }
    }
  }

  // Clean up name: remove sets/reps/equipment info
  name = name
    .replace(/\d+\s*[x×X]\s*\d+(?:\s*-\s*\d+)?/g, '')
    .replace(/\d+\s*sets?\s*(?:of\s*)?\d*\s*(?:reps?)?/gi, '')
    .replace(/\d+\s*reps?/gi, '')
    .replace(/\bsets?\b/gi, '');

  // Remove equipment mentions from name
  for (const eq of EQUIPMENT_KEYWORDS) {
    const re = new RegExp('\\b' + eq.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'gi');
    name = name.replace(re, '');
  }

  // Remove common delimiters and clean up
  name = name
    .replace(/[-:,()]+/g, ' ')
    .replace(/\bwith\b/gi, '')
    .replace(/\busing\b/gi, '')
    .replace(/\bon\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (!name) name = 'Exercise';

  return {
    id: crypto.randomUUID(),
    name,
    sets: sets || 3,
    reps: reps || '10',
    equipment: equipment || 'bodyweight'
  };
}

// --- Render ---
function setView(view) {
  state.view = view;
  render();
}

function render() {
  const backBtn = $('#back-btn');

  // Show/hide views
  for (const [key, getEl] of Object.entries(views)) {
    getEl().classList.toggle('hidden', state.view !== key);
  }

  // Back button
  backBtn.classList.toggle('hidden', state.view === 'input');

  if (state.view === 'editor') renderEditor();
  if (state.view === 'runner') renderRunner();
  if (state.view === 'complete') renderComplete();

  saveToStorage();
}

function renderEditor() {
  const list = $('#exercise-list');
  const exercises = state.plan.exercises;

  list.innerHTML = exercises.map((ex, i) => `
    <div class="exercise-card" data-id="${ex.id}">
      <div class="exercise-card-header">
        <div class="exercise-num">${i + 1}</div>
        <input type="text" value="${escHtml(ex.name)}" data-field="name" data-index="${i}" />
      </div>
      <div class="exercise-fields">
        <div class="field-group">
          <label>Sets</label>
          <input type="number" min="1" max="99" value="${ex.sets}" data-field="sets" data-index="${i}" />
        </div>
        <div class="field-group">
          <label>Reps</label>
          <input type="text" value="${escHtml(String(ex.reps))}" data-field="reps" data-index="${i}" />
        </div>
        <div class="field-group">
          <label>Equipment</label>
          <input type="text" value="${escHtml(ex.equipment)}" data-field="equipment" data-index="${i}" />
        </div>
      </div>
      <div class="exercise-card-actions">
        ${i > 0 ? `<button class="card-action-btn move-btn" data-dir="up" data-index="${i}" title="Move up">&#9650;</button>` : ''}
        ${i < exercises.length - 1 ? `<button class="card-action-btn move-btn" data-dir="down" data-index="${i}" title="Move down">&#9660;</button>` : ''}
        <button class="card-action-btn delete-btn" data-index="${i}" title="Delete">&#128465;</button>
      </div>
    </div>
  `).join('');
}

function renderRunner() {
  const { currentExerciseIndex, currentSet, phase } = state.runner;
  const exercises = state.plan.exercises;
  const ex = exercises[currentExerciseIndex];
  if (!ex) return;

  const totalSets = exercises.reduce((sum, e) => sum + e.sets, 0);
  const completedSets = exercises.slice(0, currentExerciseIndex).reduce((sum, e) => sum + e.sets, 0) + (currentSet - 1);
  const progressPct = (completedSets / totalSets) * 100;

  $('#runner-progress').innerHTML = `
    Exercise ${currentExerciseIndex + 1} of ${exercises.length}
    <div class="progress-bar"><div class="progress-fill" style="width:${progressPct}%"></div></div>
  `;

  // Set indicators
  const dots = Array.from({ length: ex.sets }, (_, i) => {
    const cls = i < currentSet - 1 ? 'done' : i === currentSet - 1 ? 'current' : '';
    return `<div class="set-dot ${cls}"></div>`;
  }).join('');

  $('#runner-card').innerHTML = `
    <div class="runner-exercise-name">${escHtml(ex.name)}</div>
    <div class="runner-details">
      <div class="runner-detail">
        <div class="runner-detail-value">${currentSet}/${ex.sets}</div>
        <div class="runner-detail-label">Set</div>
      </div>
      <div class="runner-detail">
        <div class="runner-detail-value">${escHtml(String(ex.reps))}</div>
        <div class="runner-detail-label">Reps</div>
      </div>
    </div>
    <div class="runner-equipment">Equipment: ${escHtml(ex.equipment)}</div>
    <div class="set-indicators">${dots}</div>
  `;

  // Timer
  const timerContainer = $('#rest-timer-container');
  if (phase === 'resting') {
    timerContainer.classList.remove('hidden');
    updateTimerDisplay();
  } else {
    timerContainer.classList.add('hidden');
  }

  // Actions
  if (phase === 'ready') {
    $('#runner-actions').innerHTML = `
      <button id="done-set-btn" class="btn btn-primary">Done with Set</button>
      <button id="skip-exercise-btn" class="btn btn-secondary">Skip Exercise</button>
    `;
  } else {
    $('#runner-actions').innerHTML = `
      <button id="skip-rest-btn" class="btn btn-primary">Skip Rest</button>
    `;
  }
}

function updateTimerDisplay() {
  const { restRemaining, restSeconds } = state.runner;
  $('#timer-text').textContent = restRemaining;
  const circumference = 2 * Math.PI * 54; // r=54
  const offset = circumference * (1 - restRemaining / restSeconds);
  $('.timer-fg').style.strokeDashoffset = offset;
}

function renderComplete() {
  const elapsed = Math.round((Date.now() - state.runner.startTime) / 1000);
  const mins = Math.floor(elapsed / 60);
  const secs = elapsed % 60;
  const totalExercises = state.plan.exercises.length;
  const totalSets = state.plan.exercises.reduce((s, e) => s + e.sets, 0);

  $('#complete-stats').innerHTML = `
    <p>${totalExercises} exercises completed</p>
    <p>${totalSets} total sets</p>
    <p>Time: ${mins}m ${secs.toString().padStart(2, '0')}s</p>
  `;
}

// --- Timer Logic ---
function startRestTimer() {
  state.runner.phase = 'resting';
  state.runner.restRemaining = state.runner.restSeconds;

  state.runner.timerId = setInterval(() => {
    state.runner.restRemaining--;
    if (state.runner.restRemaining <= 0) {
      clearInterval(state.runner.timerId);
      state.runner.timerId = null;
      playAlert();
      advanceToNext();
    }
    render();
  }, 1000);

  render();
}

function stopTimer() {
  if (state.runner.timerId) {
    clearInterval(state.runner.timerId);
    state.runner.timerId = null;
  }
}

function advanceToNext() {
  const { currentExerciseIndex, currentSet } = state.runner;
  const ex = state.plan.exercises[currentExerciseIndex];

  if (currentSet < ex.sets) {
    state.runner.currentSet++;
    state.runner.phase = 'ready';
  } else if (currentExerciseIndex < state.plan.exercises.length - 1) {
    state.runner.currentExerciseIndex++;
    state.runner.currentSet = 1;
    state.runner.phase = 'ready';
  } else {
    setView('complete');
    return;
  }
  render();
}

function playAlert() {
  // Vibrate
  if (navigator.vibrate) navigator.vibrate([200, 100, 200]);

  // Beep
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = 880;
    gain.gain.value = 0.3;
    osc.start();
    osc.stop(ctx.currentTime + 0.2);
  } catch (e) { /* silent fail */ }
}

// --- Persistence ---
function saveToStorage() {
  try {
    localStorage.setItem('workout-tracker', JSON.stringify({
      plan: state.plan,
      restSeconds: state.runner.restSeconds
    }));
  } catch (e) { /* quota exceeded */ }
}

function loadFromStorage() {
  try {
    const data = JSON.parse(localStorage.getItem('workout-tracker'));
    if (data && data.plan && data.plan.exercises.length > 0) {
      state.plan = data.plan;
      if (data.restSeconds) state.runner.restSeconds = data.restSeconds;
      return true;
    }
  } catch (e) { /* ignore */ }
  return false;
}

// --- Helpers ---
function escHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

// --- Event Handlers ---
document.addEventListener('DOMContentLoaded', () => {
  // Restore saved plan and go to editor if available
  if (loadFromStorage()) {
    setView('editor');
  }

  // Parse button
  $('#parse-btn').addEventListener('click', () => {
    const text = $('#plan-input').value.trim();
    if (!text) return;
    state.plan.exercises = parsePlan(text);
    if (state.plan.exercises.length === 0) return;
    setView('editor');
  });

  // Back button
  $('#back-btn').addEventListener('click', () => {
    if (state.view === 'editor') {
      setView('input');
    } else if (state.view === 'runner') {
      stopTimer();
      state.runner.phase = 'ready';
      setView('editor');
    } else if (state.view === 'complete') {
      setView('input');
    }
  });

  // Editor events (delegated)
  $('#exercise-list').addEventListener('input', (e) => {
    const idx = parseInt(e.target.dataset.index);
    const field = e.target.dataset.field;
    if (isNaN(idx) || !field) return;

    const ex = state.plan.exercises[idx];
    if (field === 'sets') {
      ex.sets = Math.max(1, parseInt(e.target.value) || 1);
    } else if (field === 'reps') {
      ex.reps = e.target.value;
    } else if (field === 'name') {
      ex.name = e.target.value;
    } else if (field === 'equipment') {
      ex.equipment = e.target.value;
    }
    saveToStorage();
  });

  $('#exercise-list').addEventListener('click', (e) => {
    const btn = e.target.closest('.card-action-btn');
    if (!btn) return;
    const idx = parseInt(btn.dataset.index);
    const exercises = state.plan.exercises;

    if (btn.classList.contains('delete-btn')) {
      exercises.splice(idx, 1);
      renderEditor();
      saveToStorage();
    } else if (btn.classList.contains('move-btn')) {
      const dir = btn.dataset.dir;
      const newIdx = dir === 'up' ? idx - 1 : idx + 1;
      if (newIdx >= 0 && newIdx < exercises.length) {
        [exercises[idx], exercises[newIdx]] = [exercises[newIdx], exercises[idx]];
        renderEditor();
        saveToStorage();
      }
    }
  });

  // Add exercise
  $('#add-exercise-btn').addEventListener('click', () => {
    state.plan.exercises.push({
      id: crypto.randomUUID(),
      name: 'New Exercise',
      sets: 3,
      reps: '10',
      equipment: 'bodyweight'
    });
    renderEditor();
    // Focus the new exercise name input
    const inputs = $$('.exercise-card-header input');
    if (inputs.length > 0) inputs[inputs.length - 1].focus();
  });

  // Start workout
  $('#start-workout-btn').addEventListener('click', () => {
    if (state.plan.exercises.length === 0) return;
    state.runner.currentExerciseIndex = 0;
    state.runner.currentSet = 1;
    state.runner.phase = 'ready';
    state.runner.startTime = Date.now();
    setView('runner');
  });

  // Runner events (delegated)
  $('#runner-actions').addEventListener('click', (e) => {
    const btn = e.target.closest('.btn');
    if (!btn) return;

    if (btn.id === 'done-set-btn') {
      startRestTimer();
    } else if (btn.id === 'skip-rest-btn') {
      stopTimer();
      advanceToNext();
    } else if (btn.id === 'skip-exercise-btn') {
      stopTimer();
      if (state.runner.currentExerciseIndex < state.plan.exercises.length - 1) {
        state.runner.currentExerciseIndex++;
        state.runner.currentSet = 1;
        state.runner.phase = 'ready';
        render();
      } else {
        setView('complete');
      }
    }
  });

  // Rest time options
  $('#rest-options').addEventListener('click', (e) => {
    const opt = e.target.closest('.rest-opt');
    if (!opt) return;
    $$('.rest-opt').forEach(o => o.classList.remove('active'));
    opt.classList.add('active');
    state.runner.restSeconds = parseInt(opt.dataset.rest);
    saveToStorage();
  });

  // New workout
  $('#new-workout-btn').addEventListener('click', () => {
    state.plan.exercises = [];
    localStorage.removeItem('workout-tracker');
    $('#plan-input').value = '';
    setView('input');
  });
});
