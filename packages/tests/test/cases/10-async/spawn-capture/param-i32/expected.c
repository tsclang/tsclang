#include "runtime.h"

typedef struct { int32_t n; } _spawn_0_env;

static void *_spawn_0_fn(void *_arg) {
    _spawn_0_env *env = (_spawn_0_env *)_arg;
    tsc_out_f64((double)(env->n * 2));
    tsc_out_ch('\n');
    free(env);
    return NULL;
}

typedef struct {
    int32_t _state; bool _done;
    int32_t n;
    tsc_thread_t _t_0;
} work_state;

static void work_poll(work_state *self) {
    switch (self->_state) {
        case 0: {
            _spawn_0_env *_env_0 = malloc(sizeof(_spawn_0_env));
            _env_0->n = self->n;
            self->_t_0 = tsc_thread_spawn(_spawn_0_fn, _env_0);
            self->_state = 1;
        }
        case 1:
            if (!tsc_thread_done(self->_t_0)) return;
            tsc_thread_join(self->_t_0);
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; bool _done; work_state _await_0; } main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = (work_state){0};
            self->_await_0.n = 21;
            self->_state = 1;
            /* fall through */
        case 1:
            work_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            self->_done = true;
            return;
    }
}

int main(void) {
    TSC_INIT();
    main_state _main_sm = {0};
    while (!_main_sm._done) {
        main_poll(&_main_sm);
    }
    return 0;
}
