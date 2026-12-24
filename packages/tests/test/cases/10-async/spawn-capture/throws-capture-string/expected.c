#include "runtime.h"

typedef struct { TscError _base; } JobErr;

static JobErr JobErr_new(String msg) {
    JobErr self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

typedef struct { bool ok; union { int _dummy; JobErr error; }; } Result_void_JobErr;
typedef struct { Result_void_JobErr result; String tag; } _spawn_0_env;

static void *_spawn_0_fn(void *_arg) {
    _spawn_0_env *env = (_spawn_0_env *)_arg;
    tsc_out_string(env->tag);
    tsc_out_ch('\n');
    env->result = (Result_void_JobErr){.ok = false, .error = JobErr_new(STR_LIT("boom"))};
    return NULL;
}

typedef struct {
    int32_t _state; bool _done;
    String tag;
    tsc_thread_t _t_0;
    _spawn_0_env * _env_0;
} main_state;
static void JobErr_free(JobErr *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_void_JobErr_free(Result_void_JobErr *r) {
    if (!r->ok) {
        JobErr_free(&r->error);
    }
}

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            tsc_string_release(self->tag);
            self->tag = STR_LIT("job-42"); {
            self->_env_0 = malloc(sizeof(_spawn_0_env));
            self->_env_0->tag = self->tag;
            tsc_string_retain(self->_env_0->tag);
            self->_t_0 = tsc_thread_spawn(_spawn_0_fn, self->_env_0);
            self->_state = 1;
        }
        case 1:
            ;
            Result_void_JobErr _try_err_0 = {0};
            if (!tsc_thread_done(self->_t_0)) return;
            tsc_thread_join(self->_t_0);
            if (!self->_env_0->result.ok) {
                _try_err_0 = (Result_void_JobErr){.ok = false, .error = self->_env_0->result.error};
                tsc_string_release(self->_env_0->tag);
                free(self->_env_0);
                goto _catch_0;
            }
            tsc_string_release(self->_env_0->tag);
            free(self->_env_0);
            goto _after_0;
            _catch_0: {
                (void)_try_err_0.error;
                tsc_out_str("caught\n");
                Result_void_JobErr_free(&_try_err_0);
            }
            _after_0: ;
            goto _cleanup;
        _cleanup:
            tsc_string_release(self->tag);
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
