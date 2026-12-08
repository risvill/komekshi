import { apiFetch } from './api';
import { Task, TaskStatus } from '@/types/task';

export type CreateTaskData = {
  title: string;
  deadline?: string | null;
  order_ids?: string[];
};

export type UpdateTaskData = {
  order_ids?: string[];
  confirm_shared_task_change?: boolean;
  title?: string;
  deadline?: string | null;
};

function normalizeTask(task: Task): Task {
  return {
    ...task,
    orders: task.orders ?? [],
  };
}

export async function getTasks(token: string): Promise<Task[]> {
  const tasks = await apiFetch('/tasks', {}, token);

  return tasks.map(normalizeTask);
}

export async function createTask(
  token: string,
  task: CreateTaskData,
  idempotencyKey?: string
): Promise<Task> {
  const newTask = await apiFetch(
    '/tasks',
    {
      method: 'POST',
      idempotencyKey,
      body: JSON.stringify(task),
    },
    token
  );

  return normalizeTask(newTask);
}

export async function updateTask(
  token: string,
  taskId: string,
  task: UpdateTaskData
): Promise<Task> {
  const updatedTask = await apiFetch(
    `/tasks/${taskId}`,
    {
      method: 'PATCH',
      body: JSON.stringify(task),
    },
    token
  );

  return normalizeTask(updatedTask);
}

export async function updateTaskStatus(
  token: string,
  taskId: string,
  status: TaskStatus,
  confirmation: TaskConfirmation = {}
): Promise<Task> {
  const updatedTask = await apiFetch(
    `/tasks/${taskId}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ status, ...confirmation }),
    },
    token
  );

  return normalizeTask(updatedTask);
}

export async function deleteTask(
  token: string,
  taskId: string,
  confirmation: TaskConfirmation = {}
): Promise<void> {
  return apiFetch(
    `/tasks/${taskId}`,
    {
      method: 'DELETE',
      body: JSON.stringify(confirmation),
    },
    token
  );
}

export async function getTask(
  token: string,
  taskId: string
): Promise<Task> {
  const task = await apiFetch(
    `/tasks/${taskId}`,
    {},
    token
  );

  return normalizeTask(task);
}
export type TaskConfirmation = { confirm?: boolean; expected_updated_at?: string; expected_order_ids?: string[] };
