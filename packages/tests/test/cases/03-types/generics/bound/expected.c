#include "runtime.h"

typedef struct { double id; String name; } _anon_0;

int32_t getId__anon_0(_anon_0 obj) {
    return obj.id;
}

int main(void) {
    TSC_INIT();
    _anon_0 user = {.id = 7, .name = STR_LIT("Alice")};
    tsc_out_i32(getId__anon_0(user));
    tsc_out_ch('\n');
    return 0;
}
