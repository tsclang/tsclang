#include "runtime.h"

typedef struct { TscError _base; } IOError;
typedef struct { bool ok; union { int32_t value; IOError error; }; } Result_i32_IOError;

static IOError IOError_new(String msg) {
    IOError self = {0};
    (self._base.message = msg, tsc_string_retain(self._base.message));
    return self;
}

Result_i32_IOError risky(void) {
    return (Result_i32_IOError){.ok = true, .value = 42};
}

void foo_i32(int32_t x) {
    tsc_out_i32(x);
    tsc_out_ch('\n');
}

void caller(void) {
    Result_i32_IOError _res_0 = risky();
    if (!_res_0.ok) { tsc_panic("E409", _res_0.error._base.message); }
    foo_i32(_res_0.value);
}

int main(void) {
    TSC_INIT();
    return 0;
}
