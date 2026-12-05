#include "runtime.h"

typedef struct { TscError _base; } FailErr;
static FailErr FailErr_new(String msg) { FailErr s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

typedef struct { bool ok; union { int _dummy; FailErr error; }; } Result_void_FailErr;

typedef struct { int32_t _state; Result_void_FailErr _result; bool _done; } fail_state;

static void fail_poll(fail_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = (Result_void_FailErr){.ok = false, .error = FailErr_new(STR_LIT("boom"))};
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; bool _done; fail_state _await_0; TscSleepAwaitable _await_1; } main_state;
static void FailErr_free(FailErr *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_void_FailErr_free(Result_void_FailErr *r) {
    if (!r->ok) {
        FailErr_free(&r->error);
    }
}

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = (fail_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            fail_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            if (!self->_await_0._result.ok) goto _catch_0;
            tsc_out_str("unreachable\n");
            goto _after_0;
            _catch_0: {
                (void)self->_await_0._result.error;
                tsc_out_str("caught\n");
                Result_void_FailErr_free(&self->_await_0._result);
            }
            _after_0: ;
            self->_await_1 = tsc_sleep_awaitable(5);
            self->_state = 2;
            /* fall through */
        case 2:
            tsc_sleep_poll(&self->_await_1);
            if (!self->_await_1._done) return;
            tsc_out_str("fin\n");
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
