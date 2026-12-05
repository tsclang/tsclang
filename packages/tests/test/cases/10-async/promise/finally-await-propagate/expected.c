#include "runtime.h"

typedef struct { TscError _base; } ErrA;
static ErrA ErrA_new(String msg) { ErrA s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

typedef struct { bool ok; union { int _dummy; ErrA error; }; } Result_void_ErrA;

typedef struct { int32_t _state; Result_void_ErrA _result; bool _done; TscSleepAwaitable _await_0; TscSleepAwaitable _await_1; } mayFail_state;
static void ErrA_free(ErrA *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_void_ErrA_free(Result_void_ErrA *r) {
    if (!r->ok) {
        ErrA_free(&r->error);
    }
}

static void mayFail_poll(mayFail_state *self) {
    switch (self->_state) {
        case 0:
            ;
            Result_void_ErrA _try_err_0 = {0};
            self->_await_0 = tsc_sleep_awaitable(1);
            self->_state = 1;
            /* fall through */
        case 1:
            tsc_sleep_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            _try_err_0 = (Result_void_ErrA){.ok = false, .error = ErrA_new(STR_LIT("boom"))};
            goto _err_0;
            _err_0:
                self->_result = (Result_void_ErrA){.ok = false, .error = _try_err_0.error};
                self->_await_1 = tsc_sleep_awaitable(5);
                self->_state = 2;
                /* fall through */
        case 2:
                tsc_sleep_poll(&self->_await_1);
                if (!self->_await_1._done) return;
                tsc_out_str("fin\n");
                self->_done = true;
                return;
            _after_0: ;
            self->_await_1 = tsc_sleep_awaitable(5);
            self->_state = 3;
            /* fall through */
        case 3:
            tsc_sleep_poll(&self->_await_1);
            if (!self->_await_1._done) return;
            tsc_out_str("fin\n");
            self->_result = (Result_void_ErrA){.ok = true};
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; bool _done; mayFail_state _await_0; } main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = (mayFail_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            mayFail_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            if (!self->_await_0._result.ok) goto _catch_2;
            goto _after_2;
            _catch_2: {
                (void)self->_await_0._result.error;
                tsc_out_str("caught\n");
                Result_void_ErrA_free(&self->_await_0._result);
            }
            _after_2: ;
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
