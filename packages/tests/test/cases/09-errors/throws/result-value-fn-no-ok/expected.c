#include "runtime.h"

typedef struct { TscError _base; } Err;
typedef struct { bool ok; union { String value; Err error; }; } Result_string_Err;

Result_string_Err read(void) {
    return (Result_string_Err){.ok = true, .value = STR_LIT("hello")};
}

void show(void) {
    const Result_string_Err result = read();
    printf("%s\n", result.value.data);
}

int main(void) {
    TSC_INIT();
    show();
    return 0;
}
