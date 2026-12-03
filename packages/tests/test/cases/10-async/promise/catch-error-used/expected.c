#include "runtime.h"

typedef struct { bool ok; union { int32_t value; TscError error; }; } Result_i32_TscError;

typedef struct { int32_t _state; Result_i32_TscError _result; bool _done; } mayFail_state;

static void mayFail_poll(mayFail_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = (Result_i32_TscError){.ok = false, .error = (TscError){ .message = STR_LIT("boom") }};
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; int _result; bool _done; mayFail_state _await_0; } main_state;
static void Result_i32_TscError_free(Result_i32_TscError *r) {
    if (!r->ok) {
        tsc_string_release(r->error.message);
    }
}

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = (mayFail_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            mayFail_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            if (!self->_await_0._result.ok) goto _catch_0;
            int32_t v = self->_await_0._result.value;
            tsc_out_i32(v);
            tsc_out_ch('\n');
            goto _after_0;
            _catch_0: {
                TscError e = self->_await_0._result.error;
                tsc_out_string(e.message);
                tsc_out_ch('\n');
                Result_i32_TscError_free(&self->_await_0._result);
            }
            _after_0: ;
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
