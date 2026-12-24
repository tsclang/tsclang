#include "runtime.h"

typedef struct { String msg; } _spawn_0_env;

static void *_spawn_0_fn(void *_arg) {
    _spawn_0_env *env = (_spawn_0_env *)_arg;
    tsc_out_string(env->msg);
    tsc_out_ch('\n');
    tsc_string_release(env->msg);
    free(env);
    return NULL;
}

typedef struct {
    int32_t _state; bool _done;
    String msg;
    tsc_thread_t _t_0;
} main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            tsc_string_release(self->msg);
            self->msg = STR_LIT("hello-from-frame"); {
            _spawn_0_env *_env_0 = malloc(sizeof(_spawn_0_env));
            _env_0->msg = self->msg;
            tsc_string_retain(_env_0->msg);
            self->_t_0 = tsc_thread_spawn(_spawn_0_fn, _env_0);
            self->_state = 1;
        }
        case 1:
            if (!tsc_thread_done(self->_t_0)) return;
            tsc_thread_join(self->_t_0);
            goto _cleanup;
        _cleanup:
            tsc_string_release(self->msg);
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
