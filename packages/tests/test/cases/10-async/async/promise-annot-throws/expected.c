#include "runtime.h"

typedef struct { TscError _base; } Err;
static Err Err_new(String msg) { Err s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

typedef struct { bool ok; union { int32_t value; Err error; }; } Result_i32_Err;

typedef struct { int32_t _state; Result_i32_Err _result; bool _done; } item_state;

static void item_poll(item_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = (Result_i32_Err){.ok = false, .error = Err_new(STR_LIT("boom"))};
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; Result_i32_Err _result; bool _done; item_state _await_0; } caller_state;

static void caller_poll(caller_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = (item_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            item_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            if (!self->_await_0._result.ok) {
                self->_result = (Result_i32_Err){.ok = false, .error = self->_await_0._result.error};
                self->_done = true;
                return;
            }
            int32_t x = self->_await_0._result.value;
            self->_result = (Result_i32_Err){.ok = true, .value = x};
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; int _result; bool _done; caller_state _await_0; } main_state;
static void Err_free(Err *self) {
    if (!self) return;
    tsc_string_release(self->_base.message);
}

static void Result_i32_Err_free(Result_i32_Err *r) {
    if (!r->ok) {
        Err_free(&r->error);
    }
}

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            self->_await_0 = (caller_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            caller_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            if (!self->_await_0._result.ok) goto _catch_0;
            int32_t v = self->_await_0._result.value;
            tsc_out_i32(v);
            tsc_out_ch('\n');
            goto _after_0;
            _catch_0: {
                Err e = self->_await_0._result.error;
                tsc_out_string(e._base.message);
                tsc_out_ch('\n');
                Result_i32_Err_free(&self->_await_0._result);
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
