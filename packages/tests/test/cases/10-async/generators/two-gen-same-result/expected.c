#include "runtime.h"

typedef struct { TscError _base; } GenErr;

typedef struct { bool ok; union { int32_t value; GenErr error; }; } Result_i32_GenErr;
typedef struct { int32_t _state; bool _done; Result_i32_GenErr _result; } first_state;
typedef struct { Result_i32_GenErr value; bool done; } first_result;

static first_result first_next(first_state *self) {
    switch (self->_state) {
        case 0:
            self->_state = 1;
            return (first_result){(Result_i32_GenErr){.ok = true, .value = 1}, false};
        case 1:
            self->_done = true;
            return (first_result){(Result_i32_GenErr){.ok = false}, true};
    }
    return (first_result){(Result_i32_GenErr){.ok = false}, true};
}
typedef struct { int32_t _state; bool _done; Result_i32_GenErr _result; } second_state;
typedef struct { Result_i32_GenErr value; bool done; } second_result;

static second_result second_next(second_state *self) {
    switch (self->_state) {
        case 0:
            self->_state = 1;
            return (second_result){(Result_i32_GenErr){.ok = true, .value = 2}, false};
        case 1:
            self->_done = true;
            return (second_result){(Result_i32_GenErr){.ok = false}, true};
    }
    return (second_result){(Result_i32_GenErr){.ok = false}, true};
}

int main(void) {
    TSC_INIT();
    tsc_out_f64(1.0);
    tsc_out_ch('\n');
    return 0;
}
