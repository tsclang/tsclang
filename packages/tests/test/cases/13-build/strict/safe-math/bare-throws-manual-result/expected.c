#include "runtime.h"

typedef struct { TscError _base; } IOError;
static IOError IOError_new(String msg) { IOError s = {0}; s._base.message = msg; return s; }

typedef struct { bool ok; union { int32_t value; IOError error; }; } Result_i32_IOError;

Result_i32_IOError risky(void) {
    return (Result_i32_IOError){.ok = false, .error = IOError_new(STR_LIT("fail"))};
}

void caller(void) {
    Result_i32_IOError r = risky();
    if (!r.ok) {
        tsc_out_str("error\n");
    } else {
        tsc_out_i32(r.value);
        tsc_out_ch('\n');
    }
}

int main(void) {
    TSC_INIT();
    return 0;
}
