#include "runtime.h"

typedef struct { TscError _base; } Err;
typedef struct { bool ok; union { String value; Err error; }; } Result_string_Err;

Result_string_Err read(void) {
    return (Result_string_Err){.ok = true, .value = STR_LIT("hello")};
}

int main(void) {
    TSC_INIT();
    const Result_string_Err result = read();
    const bool ok = result.ok;
    if (ok) {
        tsc_out_string(result.value);
        tsc_out_ch('\n');
    }
    return 0;
}
