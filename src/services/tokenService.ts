import { supabase } from '@/lib/auth';
import { ANALYSIS_METHOD_COSTS } from '@/constants/aiModels';

let hasSynced = false;

/**
 * 1. 서버 실행/초기 로딩 시점 단가 변동 여부 동기화 로직
 * 코드 상에 선언된 ANALYSIS_METHOD_COSTS의 단가 정책이 Supabase DB와 다른 경우 새로운 단가 변동 레코드를 추가합니다.
 */
export async function syncMethodCosts() {
    if (hasSynced) return;
    hasSynced = true;

    console.log("[TOKEN_SERVICE] Verifying analysis method costs with Database...");
    
    try {
        const methods = Object.keys(ANALYSIS_METHOD_COSTS) as Array<keyof typeof ANALYSIS_METHOD_COSTS>;

        for (const method of methods) {
            const codeCost = ANALYSIS_METHOD_COSTS[method];

            // DB에서 해당 분석 방식의 가장 최신 단가 레코드 1개 조회
            const { data, error } = await supabase
                .from('method_cost')
                .select('cost')
                .eq('method', method)
                .order('changed_date', { ascending: false })
                .limit(1);

            if (error) {
                console.error(`[TOKEN_SERVICE] Error fetching cost for method ${method}:`, error.message);
                continue;
            }

            // DB 기록이 없거나 코드 상의 단가 정책이 다르면 새 변동 이력(Tuple) 추가
            if (!data || data.length === 0 || data[0].cost !== codeCost) {
                console.log(`[TOKEN_SERVICE] Cost policy changed for [${method}]: DB cost is ${data?.[0]?.cost ?? 'NULL'}, New code cost is ${codeCost}. Writing new policy...`);
                
                const { error: insertErr } = await supabase
                    .from('method_cost')
                    .insert({
                        method: method,
                        cost: codeCost,
                        changed_date: new Date().toISOString()
                    });

                if (insertErr) {
                    console.error(`[TOKEN_SERVICE] Failed to update cost policy for ${method}:`, insertErr.message);
                } else {
                    console.log(`[TOKEN_SERVICE] Cost policy for [${method}] successfully updated in DB.`);
                }
            }
        }
    } catch (err) {
        console.error("[TOKEN_SERVICE] Cost synchronization process aborted with error:", err);
    }
}

/**
 * 2. 로그인/로딩 시점 유저 프로필 자동 생성 및 무료 토큰 지급 (1,400개)
 */
export async function ensureUserProfileExists(userId: string) {
    try {
        const { data, error } = await supabase
            .from('users')
            .select('*')
            .eq('id', userId)
            .single();

        if (error || !data) {
            console.log(`[TOKEN_SERVICE] Creating profile in public.users for user ${userId} with 1400 free tokens...`);
            
            const { data: newUser, error: createError } = await supabase
                .from('users')
                .insert({
                    id: userId,
                    purchased_tokens: 1400,
                    remaining_tokens: 1400
                })
                .select('*')
                .single();

            if (createError) {
                console.error("[TOKEN_SERVICE] Failed to auto-create user profile:", createError.message);
                return null;
            }
            return newUser;
        }

        return data;
    } catch (err) {
        console.error("[TOKEN_SERVICE] Error ensuring user profile exists:", err);
        return null;
    }
}

/**
 * 3. 유저 토큰 잔액 조회 헬퍼
 */
export async function getUserTokens(userId: string) {
    const profile = await ensureUserProfileExists(userId);
    return {
        purchased: profile?.purchased_tokens ?? 0,
        remaining: profile?.remaining_tokens ?? 0
    };
}

/**
 * 4. 토큰 선차감 로직
 * 분석 시작 시점, DB에서 최신 단가를 조회하여 차감할 수 있을 경우 즉시 차감 후 차감 완료 여부를 반환합니다.
 */
export async function deductTokens(userId: string, method: 'lite' | 'deep', count: number = 1) {
    const logRef = `[TOKEN_DEDUCT: User ${userId.substring(0, 8)} / Method ${method}]`;
    console.log(`${logRef} Attempting deduction for ${count} slide(s)...`);

    try {
        // 단가 동기화 수행
        await syncMethodCosts();

        // 1. DB에서 가장 최신의 단가 조회
        const { data: costData, error: costErr } = await supabase
            .from('method_cost')
            .select('cost')
            .eq('method', method)
            .order('changed_date', { ascending: false })
            .limit(1)
            .single();

        let cost = ANALYSIS_METHOD_COSTS[method]; // Fallback to local settings if DB query fails
        if (costData && !costErr) {
            cost = costData.cost;
        }

        const totalCost = cost * count;
        console.log(`${logRef} Per slide cost: ${cost}, Total required: ${totalCost}`);

        // 2. 유저 프로필 조회 및 잔액 검증
        const user = await ensureUserProfileExists(userId);
        if (!user) {
            throw new Error("유저 프로필을 조회할 수 없습니다.");
        }

        if (user.remaining_tokens < totalCost) {
            throw new Error(`잔여 토큰이 부족합니다. (요구 토큰: ${totalCost}, 잔여 토큰: ${user.remaining_tokens})`);
        }

        // 3. 토큰 차감 수행
        const { error: updateErr } = await supabase
            .from('users')
            .update({ remaining_tokens: user.remaining_tokens - totalCost })
            .eq('id', userId);

        if (updateErr) {
            console.error(`${logRef} DB update failed:`, updateErr.message);
            throw new Error(`토큰 차감 처리에 실패했습니다: ${updateErr.message}`);
        }

        console.log(`${logRef} Successful deduction. Old balance: ${user.remaining_tokens}, New balance: ${user.remaining_tokens - totalCost}`);
        return { 
            success: true, 
            deducted: totalCost, 
            remaining: user.remaining_tokens - totalCost 
        };
    } catch (err: any) {
        console.error(`${logRef} Error:`, err.message);
        throw err;
    }
}

/**
 * 5. 데모용 토큰 충전 로직
 */
export async function rechargeTokens(userId: string, amount: number = 1400) {
    const logRef = `[TOKEN_RECHARGE: User ${userId.substring(0, 8)}]`;
    console.log(`${logRef} Attempting recharge of ${amount} tokens...`);
    
    try {
        const user = await ensureUserProfileExists(userId);
        if (!user) {
            throw new Error("유저 프로필을 조회할 수 없습니다.");
        }

        const newPurchased = user.purchased_tokens + amount;
        const newRemaining = user.remaining_tokens + amount;

        const { data, error } = await supabase
            .from('users')
            .update({
                purchased_tokens: newPurchased,
                remaining_tokens: newRemaining
            })
            .eq('id', userId)
            .select('*')
            .single();

        if (error) {
            console.error(`${logRef} DB update failed:`, error.message);
            throw new Error(`토큰 충전에 실패했습니다: ${error.message}`);
        }

        console.log(`${logRef} Recharge successful. Old: ${user.remaining_tokens}, New: ${newRemaining}`);
        return {
            success: true,
            purchased: data.purchased_tokens,
            remaining: data.remaining_tokens
        };
    } catch (err: any) {
        console.error(`${logRef} Error:`, err.message);
        throw err;
    }
}

/**
 * 6. 토큰 환불/보상 로직 (분석 실패 시)
 */
export async function refundTokens(userId: string, method: 'lite' | 'deep', count: number = 1) {
    const logRef = `[TOKEN_REFUND: User ${userId.substring(0, 8)} / Method ${method}]`;
    console.log(`${logRef} Attempting refund for ${count} slide(s)...`);

    try {
        // 1. DB에서 가장 최신의 단가 조회
        const { data: costData, error: costErr } = await supabase
            .from('method_cost')
            .select('cost')
            .eq('method', method)
            .order('changed_date', { ascending: false })
            .limit(1)
            .single();

        let cost = ANALYSIS_METHOD_COSTS[method];
        if (costData && !costErr) {
            cost = costData.cost;
        }

        const refundCost = cost * count;
        console.log(`${logRef} Per slide cost: ${cost}, Total refund: ${refundCost}`);

        // 2. 유저 프로필 조회 및 잔액 환불
        const user = await ensureUserProfileExists(userId);
        if (!user) {
            throw new Error("유저 프로필을 조회할 수 없습니다.");
        }

        const { error: updateErr } = await supabase
            .from('users')
            .update({ remaining_tokens: user.remaining_tokens + refundCost })
            .eq('id', userId);

        if (updateErr) {
            console.error(`${logRef} DB update failed:`, updateErr.message);
            throw new Error(`토큰 환불 처리에 실패했습니다: ${updateErr.message}`);
        }

        console.log(`${logRef} Successful refund. Old balance: ${user.remaining_tokens}, New balance: ${user.remaining_tokens + refundCost}`);
        return { 
            success: true, 
            refunded: refundCost, 
            remaining: user.remaining_tokens + refundCost 
        };
    } catch (err: any) {
        console.error(`${logRef} Refund Error:`, err.message);
        throw err;
    }
}

