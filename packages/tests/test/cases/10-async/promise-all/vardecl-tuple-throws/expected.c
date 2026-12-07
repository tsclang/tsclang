#include "runtime.h"

typedef struct { TscError _base; } Err;
typedef struct { int32_t *data; size_t length; size_t capacity; } Array_i32;

typedef struct { bool ok; union { int32_t value; Err error; }; } Result_i32_Err;

typedef struct { int32_t _state; Result_i32_Err _result; bool _done; } a_state;

static void a_poll(a_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = (Result_i32_Err){.ok = true, .value = 1};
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

typedef struct {
    int32_t _state; int _result; bool _done;
    int32_t vals_data[2];
    Array_i32 vals;
    a_state _await_0;
    b_state _await_1;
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
            if (!self->_await_0._result.ok) { self->_await_1._result = self->_await_0._result; goto _catch_0; }
            if (!self->_await_1._result.ok) goto _catch_0;
            self->vals_data[0] = self->_await_0._result.value;
            self->vals_data[1] = self->_await_1._result.value;
            self->vals = (Array_i32){.data = self->vals_data, .length = 2, .capacity = 0};
            tsc_out_i32(self->vals.data[0]);
            tsc_out_ch('\n');
            goto _after_0;
            _catch_0: {
                (void)self->_await_1._result.error;
                tsc_out_str("error\n");
                Result_i32_Err_free(&self->_await_1._result);
            }
            _after_0: ;
            goto _cleanup;
        _cleanup:
            tsc_array_free_i32(&self->vals);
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
