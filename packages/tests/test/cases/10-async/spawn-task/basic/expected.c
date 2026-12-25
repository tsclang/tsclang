#include "runtime.h"

typedef struct { int32_t _state; bool _done; int32_t n; } job_state;

static void job_poll(job_state *self) {
    switch (self->_state) {
        case 0:
            tsc_out_str("job ");
            tsc_out_i32(self->n);
            tsc_out_ch('\n');
            self->_done = true;
            return;
    }
}

typedef struct { int32_t _state; bool _done; } main_state;
static job_state _bg_task_0;
static bool _bg_task_0_started;

static void main_poll(main_state *self) {
    switch (self->_state) {
        case 0:
            tsc_out_str("before\n");
            self->_state = 1;
        case 1:
            if (_bg_task_0_started && !_bg_task_0._done) return;
            _bg_task_0 = (job_state){0};
            _bg_task_0.n = 7;
            _bg_task_0_started = true;
            tsc_out_str("after\n");
            self->_done = true;
            return;
    }
}

int main(void) {
    TSC_INIT();
    main_state _main_sm = {0};
    while (!_main_sm._done || (_bg_task_0_started && !_bg_task_0._done)) {
        if (!_main_sm._done) main_poll(&_main_sm);
        if (_bg_task_0_started && !_bg_task_0._done) job_poll(&_bg_task_0);
    }
    return 0;
}
