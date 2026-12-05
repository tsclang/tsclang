#include "runtime.h"

typedef struct { TscError _base; } Err;
static Err Err_new(String msg) { Err s = {0}; s._base.message = msg; tsc_string_retain(s._base.message); return s; }

typedef struct { bool ok; union { int32_t value; Err error; }; } Result_i32_Err;

typedef struct { int32_t _state; Result_i32_Err _result; bool _done; } a_state;

static void a_poll(a_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = (Result_i32_Err){.ok = false, .error = Err_new(STR_LIT("boom-a"))};
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; Result_i32_Err _result; bool _done; } b_state;

static void b_poll(b_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = (Result_i32_Err){.ok = true, .value = 2};
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; Result_i32_Err _result; bool _done; } step_state;

static void step_poll(step_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = (Result_i32_Err){.ok = true, .value = 3};
            self->_done = true;
            return;
    }
}

typedef struct {
    int32_t _state; int _result; bool _done;
    int32_t x;
    int32_t y;
    a_state _await_0;
    b_state _await_1;
    step_state _await_2;
} main_state;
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
            self->_await_0 = (a_state){0};
            self->_await_1 = (b_state){0};
            self->_state = 1;
            /* fall through */
        case 1:
            a_poll(&self->_await_0);
            b_poll(&self->_await_1);
            if (!self->_await_0._done || !self->_await_1._done) return;
            if (!self->_await_0._result.ok) { self->_await_2._result = self->_await_0._result; goto _catch_0; }
            if (!self->_await_1._result.ok) { self->_await_2._result = self->_await_1._result; goto _catch_0; }
            self->x = self->_await_0._result.value;
            self->y = self->_await_1._result.value;
            self->_await_2 = (step_state){0};
            self->_state = 2;
            /* fall through */
        case 2:
            step_poll(&self->_await_2);
            if (!self->_await_2._done) return;
            if (!self->_await_2._result.ok) goto _catch_0;
            int32_t z = self->_await_2._result.value;
            tsc_out_i32((int32_t)((uint32_t)(int32_t)((uint32_t)self->x + (uint32_t)self->y) + (uint32_t)z));
            tsc_out_ch('\n');
            goto _after_0;
            _catch_0: {
                Err e = self->_await_2._result.error;
                tsc_out_string(e._base.message);
                tsc_out_ch('\n');
                Result_i32_Err_free(&self->_await_2._result);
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
