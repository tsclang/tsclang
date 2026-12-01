#include "runtime.h"

typedef struct { TscError _base; } Err;
typedef struct { bool ok; union { String value; Err error; }; } Result_string_Err;

Result_string_Err read(void) {
    return (Result_string_Err){.ok = true, .value = STR_LIT("hello")};
}

void show(void) {
    const Result_string_Err result = read();
    tsc_out_string(result.value);
    tsc_out_ch('\n');
}

int main(void) {
    TSC_INIT();
    show();
    return 0;
}
