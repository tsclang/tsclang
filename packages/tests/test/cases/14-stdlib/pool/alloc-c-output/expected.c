#include "runtime.h"

typedef struct { uint8_t id; } Token;
typedef struct { bool ok; union { Token * value; TscError error; }; } Result_Token___TscError;

static Token _token_pool[2];
static uint8_t _token_pool_mask = 0;

static Token *Token_alloc(void) {
    for (int _i = 0; _i < 2; _i++) {
        if (!(_token_pool_mask & ((uint8_t)1 << _i))) {
            _token_pool_mask |= ((uint8_t)1 << _i);
            return &_token_pool[_i];
        }
    }
    return NULL;
}

Result_Token___TscError make(void) {
    Token *_pool_0 = Token_alloc();
    if (_pool_0 == NULL) {
        return (Result_Token___TscError){.ok = false, .error = (TscError){ .message = STR_LIT("pool exhausted: Token") }};
    }
    *_pool_0 = (Token){0};
    Token *t = _pool_0;
    return (Result_Token___TscError){.ok = true, .value = t};
}

int main(void) {
    TSC_INIT();
    return 0;
}
