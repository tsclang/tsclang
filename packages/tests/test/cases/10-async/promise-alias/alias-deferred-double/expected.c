#include "runtime.h"

typedef struct { int32_t _state; int32_t _result; bool _done; } work_state;

static void work_poll(work_state *self) {
    switch (self->_state) {
        case 0:
            self->_result = 5;
            self->_done = true;
            return;
    }
}

typedef struct {
    int32_t _state; bool _done;
    int32_t v;
    work_state _await_0;
    bool _aw_started_0;
} main_state;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            if (!self->_aw_started_0) {
                self->_await_0 = (work_state){0};
                self->_aw_started_0 = true;
            }
            self->_state = 1;
            /* fall through */
        case 1:
            work_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            self->v = self->_await_0._result;
            if (!self->_aw_started_0) {
                self->_await_0 = (work_state){0};
                self->_aw_started_0 = true;
            }
            self->_state = 2;
            /* fall through */
        case 2:
            work_poll(&self->_await_0);
            if (!self->_await_0._done) return;
            int32_t w = self->_await_0._result;
            tsc_out_i32((int32_t)((uint32_t)self->v + (uint32_t)w));
            tsc_out_ch('\n');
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
