#include "runtime.h"

typedef struct { bool has_value; int32_t value; } opt_i32;

int main(void) {
    TSC_INIT();
    opt_i32 a = {true, 42};
    opt_i32 b = {false, 0};
    return 0;
}
