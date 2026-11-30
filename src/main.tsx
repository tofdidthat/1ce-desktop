import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { ProductionTimerPopover } from './ProductionTimer';
import { TaskStrip } from './TaskStrip';
import './styles.css';
import './shell.css';

const timerView = new URLSearchParams(window.location.search).get('view') === 'timer';
const tasksView = new URLSearchParams(window.location.search).get('view') === 'tasks';
if (timerView) document.documentElement.classList.add('timer-view');
if (tasksView) document.documentElement.classList.add('task-strip-view');
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {tasksView ? <TaskStrip /> : timerView ? <ProductionTimerPopover /> : <App />}
  </React.StrictMode>,
);

