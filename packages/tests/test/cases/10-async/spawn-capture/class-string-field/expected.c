#include "runtime.h"

typedef struct { String text; } Label;

typedef struct { Label tag; } _spawn_0_env;

static void *_spawn_0_fn(void *_arg) {
    _spawn_0_env *env = (_spawn_0_env *)_arg;
    tsc_out_string(env->tag.text);
    tsc_out_ch('\n');
    tsc_string_release(env->tag.text);
    free(env);
    return NULL;
}

typedef struct {
    int32_t _state; bool _done;
    Label tag;
    tsc_thread_t _t_0;
} main_state;
static void Label_free(Label *self) {
    if (!self) return;
    tsc_string_release(self->text);
}

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            Label_free(&self->tag);
            self->tag = (Label){0};
            { String _tsc_tmp = STR_LIT("label-x"); tsc_string_release(self->tag.text); self->tag.text = _tsc_tmp; } {
            _spawn_0_env *_env_0 = malloc(sizeof(_spawn_0_env));
            _env_0->tag = self->tag;
            tsc_string_retain(_env_0->tag.text);
            self->_t_0 = tsc_thread_spawn(_spawn_0_fn, _env_0);
            self->_state = 1;
        }
        case 1:
            if (!tsc_thread_done(self->_t_0)) return;
            tsc_thread_join(self->_t_0);
            goto _cleanup;
        _cleanup:
            Label_free(&self->tag);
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
