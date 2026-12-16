#include "runtime.h"

typedef struct { bool _done; int32_t _result; bool _ok; int32_t _error; } Promise_i32;

int main(void) {
    TSC_INIT();
    Promise_i32 p = {0};
    p = (Promise_i32){ ._done = true, ._result = 99, ._ok = true };
    return 0;
}
